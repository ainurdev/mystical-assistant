"""A held message that runs only if the chat still is what its person read (bridge/only_if.py).

On test_send_target's invented desktops. Nothing changes the place here: each case changes the turn, the
settings or the page, and looks at what an agent really got and in which mode. The first test shows what
a message without a condition does with the same changes, which stays as it is.
Run: python -m pytest tests/test_only_if.py -q"""

import json
import os
import sys
import threading
import time
import uuid

import pytest

from bridge import (accounts, design_board, experimental, gitlevel, ladder, limits, notices, only_if, profiles, queue_manager, run_target,
                    runner, store, telegram, tool_policy)
from tests.test_held_work import _building, _go, _lines, _over as _queue_over, _until, desk  # noqa: F401
from tests.test_send_target import (AGENT, CHAT, _direct, _recover, _sql, away, chat, move, parked, phone, quiet, ran,  # noqa: F401
                                    send, shown, world)


@pytest.fixture
def read(world, monkeypatch, tmp_path):  # noqa: F811
    """`w.how`: (mode, model) of each child that was made."""
    w = world
    w.how, w.email = [], "one@invented.example"

    def cmd(*a, **k):
        w.how.append((k.get("permission_mode"), k.get("model")))
        return [sys.executable, "-c", AGENT, w.log]
    monkeypatch.setattr(runner, "_base_cmd", cmd)
    monkeypatch.setattr(profiles, "PATH", str(tmp_path / "profiles.json"))
    monkeypatch.setattr(profiles, "_cache", ((), []))
    monkeypatch.setattr(tool_policy, "_FILE", str(tmp_path / "policy.json"))
    monkeypatch.setattr(accounts, "_registry_path", lambda: str(tmp_path / "accounts.json"))
    monkeypatch.setattr(accounts, "_email_at", lambda path: w.email if path == accounts.IDENTITY else None)
    monkeypatch.setattr(experimental, "enabled", lambda: True)
    return w


def _over(sid, prompt="earlier", status="done"):
    """A turn that came and ended."""
    tid = uuid.uuid4().hex
    store.start_turn(sid, tid, prompt, [])
    store.finish_turn(tid, status, None, 1)
    return tid


def _chat(w, mode="acceptEdits", turns=1):
    sid = chat(w, w.tidy)
    store.set_permission_mode(sid, mode)
    for _ in range(turns):
        _over(sid)
    return sid


def _board(w, sid):
    """A board with a page in a file and one at an address, as the phone reads them."""
    root = design_board.root_for(store.get_session(sid))
    w.page = os.path.join(root, "till.html")
    _edit(w, "one")
    return root, design_board.put(root, root, {"title": "Till", "pages": [{"name": "Main", "file": w.page}]}, sid)["id"]


def _edit(w, words):
    with open(w.page, "w", encoding="utf-8") as f:
        f.write(f"<p>{words}</p>")


def _look(w, sid, design=False):
    """What the phone keeps: asked first, and the page read after."""
    code, got = phone(w, "GET", f"send-target?session_id={sid}&only_if=1")
    assert code == 200, got
    if design:
        w.root, board = _board(w, sid) if not hasattr(w, "page") else (w.root, w.board)
        w.board = board
        page = design_board.poll(w.root, {"board": board, "page": "Main"})[0]
        got["only_if"]["design"] = {"board": board, "pages": [{"name": "Main", "version": page["version"], "hash": page["hash"]}]}
    return got


def _yes(w, sid, at, mode="acceptEdits", **more):
    return send(w, sid, at, **{"permission_mode": mode, "pick_once": True, "only_if": at["only_if"], **more})


def _login(w):
    w.email = "two@invented.example"


def _profile(w, sid, **more):
    p = profiles.create({"name": "Other", "agent": "claude", "mode": "bypassPermissions", **more})
    store.set_session_field(sid, "profile_id", p["id"])
    store.set_permission_mode(sid, None)


CHANGES = {
    "another turn": lambda w, sid: _over(sid),
    "tighter": lambda w, sid: store.set_permission_mode(sid, "plan"),
    "looser": lambda w, sid: store.set_permission_mode(sid, "bypassPermissions"),
    "profile": lambda w, sid: _profile(w, sid),
    "profile, same mode": lambda w, sid: _profile(w, sid, mode="acceptEdits"),
    "model": lambda w, sid: store.set_session_field(sid, "model", "opus"),
    "effort": lambda w, sid: store.set_session_field(sid, "effort", "max"),
    "login": lambda w, sid: _login(w),
    "tools": lambda w, sid: store.set_disabled_tools(sid, ["Bash"]),
    "tool policy": lambda w, sid: tool_policy.set_pick("machine", "tool", "Bash", "claude", True, None, None),
    "git level": lambda w, sid: gitlevel.put("chat", sid, "push" if gitlevel.resolve(sid, "/shop")[0] != "push" else "off"),
}
PAGES = {
    "page": lambda w, sid: _edit(w, "two"),
    "page back, as another version": lambda w, sid: [(_edit(w, x), design_board.poll(w.root, {"board": w.board})) for x in ("two", "one")],
    "page gone": lambda w, sid: os.remove(w.page),
    "board gone": lambda w, sid: design_board.delete(w.root, w.board),
}
WHY = {"another turn": "turn_changed", **dict.fromkeys(PAGES, "page_changed")}


@pytest.mark.parametrize("change", ["another turn", "tighter", "looser", "model"])
def test_a_message_without_a_condition_goes_as_before(read, change):
    """The gap, and a typed message's own rule: it runs, in the mode it brings."""
    w = read
    sid = _chat(w)
    at = shown(w, sid)
    assert set(at) == {"target", "where", "busy"}
    w.waiting = lambda: CHANGES[change](w, sid)
    assert send(w, sid, at, permission_mode="acceptEdits", pick_once=True)[0] == 200
    assert len(ran(w)) == 1 and w.how[0][0] == "acceptEdits"


@pytest.mark.parametrize("design,turns", [(False, 1), (True, 1), (True, 0)])
def test_unchanged_it_runs_once_as_it_was_read(read, design, turns):
    w = read
    sid = _chat(w, turns=turns)
    at = _look(w, sid, design)
    assert (at["only_if"]["turn"] is None) == (not turns) and at["where"]["machine"]["here"]
    row = store.get_session(sid)["permission_mode"]
    code, got = _yes(w, sid, at)
    assert code == 200 and got["started"] is True
    assert len(ran(w)) == 1 and w.how == [("acceptEdits", None)] and store.get_session(sid)["permission_mode"] == row
    code, got = _yes(w, sid, at)                    # its own turn is the newest one now
    assert (code, got["why"]) == (409, "turn_changed") and len(ran(w)) == 1


@pytest.mark.parametrize("when", ["looked at", "waiting", "last"])
@pytest.mark.parametrize("change", [*CHANGES, *PAGES])
def test_changed_since_it_was_read_nothing_runs(read, change, when):
    w = read
    sid = _chat(w)
    at = _look(w, sid, design=change in PAGES)
    n = len(store.turns_of(sid))

    def do():
        {**CHANGES, **PAGES}[change](w, sid)
    if when == "looked at":
        do()
    else:
        setattr(w, when, do)
    code, got = _yes(w, sid, at)
    assert ran(w) == []
    assert code == 409 and got["why"] == WHY.get(change, "run_changed"), got
    from bridge import queue_manager
    assert not queue_manager.get().snapshot(sid)["items"]
    extra = [t for t in store.turns_of(sid)[n:] if t["prompt"] == "go on"]
    assert [t["status"] for t in extra] == (["error"] if when == "last" else [])       # only the last look has a turn to say it in


def test_a_setting_that_was_other_for_a_moment_isnt_what_it_starts_with(read, monkeypatch):
    """The runner reads the profile between two looks that both find it unchanged."""
    w = read
    sid = _chat(w)
    _profile(w, sid, mode="acceptEdits")
    pid = store.get_session(sid)["profile_id"]
    at, check = _look(w, sid), run_target.Bound.check

    def then(self, cwd=None):
        out = check(self, cwd)
        if cwd is not None:
            profiles.update(pid, {"model": "opus"})
        return out
    monkeypatch.setattr(run_target.Bound, "check", then)
    w.last = lambda: profiles.update(pid, {"model": ""})
    code, got = _yes(w, sid, at)
    assert (code, got["why"], ran(w)) == (409, "run_changed", [])
    monkeypatch.setattr(run_target.Bound, "check", check)
    profiles.update(pid, {"model": ""})
    assert _yes(w, sid, at)[0] == 200 and len(ran(w)) == 1       # it left nothing behind


@pytest.mark.parametrize("status", ["running", "error"])
def test_a_turn_that_isnt_done(read, status):
    """A review answers a finished turn. Feedback may follow one that failed."""
    w = read
    sid = _chat(w)
    at, tid = _look(w, sid), store.latest_turn_id(sid)
    _sql("UPDATE turns SET status=? WHERE id=?", status, tid)
    code, got = _yes(w, sid, at)
    assert (code, got["why"]) == (409, "busy" if status == "running" else "turn_changed")
    code, got = phone(w, "GET", f"send-target?session_id={sid}&only_if=1")
    if status == "running":
        assert (code, got["why"]) == (409, "busy")
    else:
        assert _yes(w, sid, _look(w, sid))[1]["why"] == "turn_changed" and ran(w) == []
        assert _yes(w, sid, _look(w, sid, design=True))[0] == 200
    assert len(ran(w)) == (status == "error")


def test_it_ends_no_background_command(desk, monkeypatch):  # noqa: F811
    w = desk
    monkeypatch.setattr(accounts, "_email_at", lambda path: "one@invented.example")
    sid = _chat(w)
    at = _look(w, sid)
    _direct(sid, "BUILD", sent_by="dashboard")
    _building(sid)
    code, got = _yes(w, sid, at)
    assert (code, got["why"]) == (409, "busy")
    assert phone(w, "GET", f"send-target?session_id={sid}&only_if=1")[1]["why"] == "busy"
    time.sleep(0.2)
    assert _building(sid) and not any("built" in x for x in _read(w))
    _go(w)
    assert [x for x in ran(w) if "built" in x] and not [x for x in ran(w) if x.get("told") == "go on"]


def _read(w):
    with open(w.log, encoding="utf-8") as f:
        return [json.loads(x) for x in f]


def _with(shown_, **more):
    return {**shown_, "only_if": {**shown_["only_if"], **more}}


BAD = {
    "no turn said": lambda c: c.pop("turn"), "no seal": lambda c: c.pop("at"), "no settings": lambda c: c.pop("runs"),
    "turn of another kind": lambda c: c.update(turn=0), "an empty turn": lambda c: c.update(turn=""),
    "a word nobody knows": lambda c: c.update(branch="x"), "no version": lambda c: c.pop("v"),
    "a design with nothing": lambda c: c.update(design={}), "a design as null": lambda c: c.update(design=None),
    "a page without its hash": lambda c: c.update(design={"board": "till", "pages": [{"name": "Main", "version": 1}]}),
    "a page with a path": lambda c: c.update(design={"board": "till", "pages": [{"name": "Main", "version": 1, "hash": "x", "file": "/etc"}]}),
    "a review of no turn": lambda c: c.update(turn=None),
}


@pytest.mark.parametrize("how", BAD)
def test_half_a_condition_is_none(read, how):
    w = read
    sid = _chat(w)
    at = _look(w, sid)
    BAD[how](at["only_if"])
    code, got = _yes(w, sid, at)
    assert (code, got["why"], ran(w)) == (400, "bad_condition", [])


def test_what_comes_along_picks_nothing(read):
    w = read
    sid = _chat(w)
    at = _look(w, sid)
    for more, code, why in [({"only_if": None}, 400, "bad_condition"), ({"only_if": {**at["only_if"], "v": 2}}, 409, "unsupported"),
                            ({"pick_once": False}, 400, "bad_condition"), ({"permission_mode": None}, 400, "bad_condition"),
                            ({"permission_mode": "bypassPermissions"}, 409, "run_changed"), ({"permission_mode": "plan"}, 409, "run_changed"),
                            ({"model": "opus"}, 400, "not_plain"), ({"style": "x"}, 400, "not_plain"), ({"images": []}, 400, "not_plain"),
                            ({"flow": "fix"}, 400, "not_plain"), ({"relayed": True}, 409, "elsewhere")]:
        got = _yes(w, sid, at, **more)
        assert (got[0], got[1]["why"]) == (code, why), more
    other = _chat(w)
    assert _yes(w, sid, {**at, "only_if": _look(w, other)["only_if"]})[1]["why"] == "turn_changed"
    assert _yes(w, sid, _with(at, at=_look(w, other)["only_if"]["at"]))[1]["why"] == "turn_changed"
    assert _yes(w, sid, _with(at, runs=_look(w, other)["only_if"]["runs"]))[1]["why"] == "run_changed"
    assert ran(w) == [] and len(store.turns_of(sid)) == 1


def test_after_a_restart_it_is_looked_at_again(read, monkeypatch):
    w = read
    sid = _chat(w)
    at = _look(w, sid)
    monkeypatch.setattr(only_if, "_KEY", b"another process")
    assert _yes(w, sid, at)[1]["why"] == "turn_changed" and ran(w) == []
    assert _yes(w, sid, _look(w, sid))[0] == 200 and len(ran(w)) == 1


def test_on_another_machine_there_is_none(read):
    w = read
    sid = _chat(w)
    at = _look(w, sid)
    away(w, sid)
    assert phone(w, "GET", f"send-target?session_id={sid}&only_if=1")[1]["why"] == "elsewhere"
    assert _yes(w, sid, at)[0] == 409
    held = _yes(w, sid, {**shown(w, sid), "only_if": at["only_if"]})
    assert (held[0], held[1]["why"]) == (409, "elsewhere")
    assert ran(w) == [] and not [x for x in w.sent if x[0] == "POST"]
    assert send(w, sid, shown(w, sid))[0] == 200 and len(ran(w)) == 1       # a typed one still goes there


@pytest.mark.parametrize("what", ["agent", "editor", "no login", "login off", "page at an address"])
def test_what_cant_be_checked_is_refused(read, what):
    w = read
    sid = _chat(w)
    at = _look(w, sid, design=what == "page at an address")
    if what == "agent":
        profiles._save(profiles._load() + [{"id": "p_codex", "name": "Codex", "agent": "codex", "account": "", "model": "", "mode": "", "effort": ""}])  # noqa: SLF001
        store.set_session_field(sid, "profile_id", "p_codex")
    elif what == "editor":
        store.set_origin(sid, "vscode")
    elif what == "no login":
        w.email = None
    elif what == "login off":
        accounts._save({"2": {"email": "x@invented.example", "disabled": True}})  # noqa: SLF001
        p = profiles._load() + [{"id": "p_two", "name": "Two", "agent": "claude", "account": "2", "model": "", "mode": "acceptEdits", "effort": ""}]  # noqa: SLF001
        profiles._save(p)  # noqa: SLF001
        store.set_session_field(sid, "profile_id", "p_two")
    else:
        meta = design_board.load(w.root, w.board)
        meta["pages"][0] = {"name": "Main", "url": "http://127.0.0.1:1/"}
        design_board._write_json(os.path.join(w.root, design_board.DIR, w.board, "board.json"), meta)  # noqa: SLF001
    code, got = _yes(w, sid, at)
    assert (code, got["why"]) == (409, "unverifiable") and ran(w) == []
    if what != "page at an address":
        assert phone(w, "GET", f"send-target?session_id={sid}&only_if=1")[1]["why"] == "unverifiable"


def test_a_look_keeps_no_version_and_tells_nothing(read):
    w = read
    sid = _chat(w)
    at = _look(w, sid, design=True)
    _edit(w, "two")
    before = design_board.versions(w.root, w.board, "Main")
    assert _yes(w, sid, at)[1]["why"] == "page_changed" and design_board.versions(w.root, w.board, "Main") == before
    assert set(at["only_if"]) == {"v", "turn", "at", "runs", "design"}
    assert not any(x in json.dumps(at["only_if"]) for x in (w.email, w.base, "acceptEdits"))


def test_a_device_that_reads_no_boards_asks_about_none(read, monkeypatch):
    """At `run` it sends in chats it made: a review it may, a design it can't have read."""
    w = read
    sid = _chat(w)
    at = _look(w, sid, design=True)
    w.phone["level"] = "run"
    _sql("UPDATE sessions SET origin=? WHERE id=?", f"node:{w.phone['id']}", sid)
    now = _look(w, sid)
    code, got = _yes(w, sid, _with(now, design=at["only_if"]["design"]))
    assert (code, got["why"], ran(w)) == (403, "denied", [])
    assert now["where"]["folder"] is None and _yes(w, sid, now)[0] == 200


# ── what such a turn sets going by itself ────────────────────────────────────

CUT = """
import json, os, sys, time
log, how, mode, model = sys.argv[1:5]
cut = os.environ.get("CLAUDE_CODE_RESUME_INTERRUPTED_TURN")
told = "(carried on)" if cut else json.loads(sys.stdin.readline())["message"]["content"]
with open(log, "a") as f:
    f.write(json.dumps({"told": told, "ran": [mode, model, os.path.basename(os.environ.get("CLAUDE_CONFIG_DIR", "ambient"))]}) + "\\n")
print(json.dumps({"type": "system", "subtype": "init", "session_id": "s"}), flush=True)
if len(open(log).readlines()) > 1:
    how = "ok"
end = time.time() + 20
while how != "ok" and time.time() < end and not os.path.exists(log + ".go"):
    time.sleep(0.02)
if how == "crash":
    sys.exit(1)
print(json.dumps({"type": "result", "subtype": "success", "num_turns": 1, "is_error": how != "ok", "result": how}), flush=True)
"""
ENDS = {"crash": "crash", "limit": "Claude AI usage limit reached", "limit, auto-switch": "Claude AI usage limit reached", "restart": "ok",
        "server": "API Error: 529 Overloaded", "login": "Invalid API key · Please run /login"}
SAME = ["acceptEdits", "None", "ambient"]


@pytest.fixture
def cut(parked, read, monkeypatch, tmp_path):  # noqa: F811
    """`w.end`: how the first agent ends once _go says so. Two logins, and nothing waits or tells by itself."""
    w = read
    w.end = "ok"
    monkeypatch.setattr(runner, "_base_cmd", lambda *a, **k: [sys.executable, "-c", CUT, w.log, w.end,
                                                              str(k.get("permission_mode")), str(k.get("model"))])
    for mod, name, to in ((limits, "_reset_epoch", lambda *a, **k: time.time() + 3600), (limits, "_arm_locked", lambda *a, **k: None),
                          (limits, "_last_tries", {}), (runner, "_auth_dead", {}), (runner, "_resume_fails", {}),
                          (accounts, "pick", lambda **k: 2), (accounts, "headroom", lambda slot: 80), (accounts, "note_model_out", lambda *a: None),
                          (notices, "telegram_ok", lambda *a, **k: False), (telegram, "send", lambda *a, **k: None)):
        monkeypatch.setattr(mod, name, to)
    accounts._save({"2": {"email": "x@invented.example"}})  # noqa: SLF001
    return w


def _approved(w, how, plain=False):
    """A chat whose approved turn is at work: (chat, turn)."""
    w.end = ENDS[how]
    sid = _chat(w)
    store.set_fallback_policy(sid, "auto" if "auto" in how else "wait")
    code, got = send(w, sid, shown(w, sid), permission_mode="acceptEdits", pick_once=True) if plain else _yes(w, sid, _look(w, sid))
    assert code == 200, got
    _until(lambda: _lines(w))
    return sid, got["job_id"]


def _ended(w, turn):
    _go(w)
    assert runner.get_job(turn).exited.wait(10)
    time.sleep(0.3)             # what the end sets going starts after it


def _due(sid):
    limits._pending[sid]["at"] = 0  # noqa: SLF001
    limits._fire(run=runner.start_streaming_job, notify=lambda *a, **k: None)  # noqa: SLF001


def _resumes(w, how, sid, turn, change=lambda: None):
    """It is cut as `how` says, with `change` before it is carried on. How each later agent was started."""
    if how == "crash":
        change()
        _ended(w, turn)
    else:
        _ended(w, turn)
        change()
        if how == "restart":
            _sql("UPDATE turns SET status='running' WHERE id=?", turn)
            only_if._KEY = os.urandom(32)  # noqa: SLF001 — as a new process has
            _recover(sid)
        elif how == "login":
            assert runner._auth_dead and runner.resume_after_login(1) in (True, False)  # noqa: SLF001
        else:
            assert len(_lines(w)) == 1 and limits.parked_entry(sid)["cause"] == turn        # it waits, on its own login
            _due(sid)
    ran(w)
    return [x["ran"] for x in _lines(w)[1:]]


def _said(sid):
    t = store.turns_of(sid)[-1]
    return t["status"], str(_until(lambda: store.events_of_turn(sid, t["id"])))      # written a moment after the end


@pytest.mark.parametrize("how", ENDS)
@pytest.mark.resumes
def test_carried_on_unchanged_it_runs_as_it_was_approved(cut, how):
    w = cut
    sid, turn = _approved(w, how)
    assert _resumes(w, how, sid, turn) == [SAME]
    hold = store.held_turn(turn)
    assert hold["runs"] == store.held_turn(store.latest_turn_id(sid))["runs"]                # and holds the next one
    assert not any(x in json.dumps(hold) for x in (w.email, "acceptEdits"))


LATER = {**{k: v for k, v in CHANGES.items() if k != "another turn"}, "profile on another login": lambda w, sid: _profile(w, sid, account="2"),
         "phone removed": lambda w, sid: w.trust.update(peers=[w.hub]), "phone lowered": lambda w, sid: w.phone.update(level="run"),
         "moved": lambda w, sid: move(sid, "/shop", w.shop)}


@pytest.mark.parametrize("change,how", [(c, h) for c in LATER for h in ("crash", "limit", "restart")]
                         + [(c, h) for c in ("looser", "login") for h in ("limit, auto-switch", "server", "login")])
@pytest.mark.resumes
def test_carried_on_other_than_approved_it_starts_nothing(cut, change, how):
    w = cut
    sid, turn = _approved(w, how)
    assert _resumes(w, how, sid, turn, lambda: LATER[change](w, sid)) == []
    status, said = _said(sid)
    assert status == "error" and "Not carried on by itself" in said and "send a message to go on" in said
    assert ("mode, model, profile, login or tools" in said) == (change not in ("phone removed", "phone lowered", "moved")), said
    assert not limits.parked_entry(sid)


@pytest.mark.parametrize("status", ["done", "error"])
@pytest.mark.parametrize("how", ["restart", "limit"])
def test_not_after_a_turn_that_came_in_between(cut, how, status):
    w = cut
    sid, turn = _approved(w, how)
    assert _resumes(w, how, sid, turn, lambda: _over(sid, status=status)) == []
    assert "Something else ran in this chat after" in _said(sid)[1]


def test_another_turn_near_it_isnt_held_to_its_settings(cut):
    """A desktop's own turn that a restart cuts, after an approved one that failed for good."""
    w = cut
    sid, turn = _approved(w, "restart")
    _ended(w, turn)
    _sql("UPDATE turns SET status='error' WHERE id=?", turn)
    store.set_permission_mode(sid, "bypassPermissions")
    own = _over(sid)
    _sql("UPDATE turns SET status='running' WHERE id=?", own)
    _recover(sid)
    ran(w)
    assert [x["ran"][0] for x in _lines(w)[1:]] == ["bypassPermissions"]
    assert "runs" not in store.held_turn(store.latest_turn_id(sid))


@pytest.mark.parametrize("brings", [{"account_slot": 2}, {"model": "opus"}, {"effort": "max"}, {"permission_mode": "bypassPermissions"}])
def test_a_resume_brings_no_login_model_or_mode_of_its_own(cut, brings):
    w = cut
    sid, turn = _approved(w, "restart")
    _ended(w, turn)
    _direct(sid, ladder.ACCOUNT_NUDGE, **brings)
    ran(w)
    assert len(_lines(w)) == 1 and "another mode, model or login" in _said(sid)[1]


def test_moving_it_by_hand_leaves_it_waiting(cut):
    w = cut
    sid, turn = _approved(w, "limit")
    _ended(w, turn)
    assert ladder.take(store.get_session(sid), CHAT, {"kind": "account", "slot": 2, "label": "2"}) is None
    assert len(store.turns_of(sid)) == 2 and _resumes(w, "limit", sid, turn) == [SAME]


@pytest.mark.parametrize("how", ["crash", "restart"])
@pytest.mark.resumes
def test_a_message_without_a_condition_is_carried_on_as_before(cut, how):
    w = cut
    sid, turn = _approved(w, how, plain=True)
    assert "runs" not in store.held_turn(turn)
    got = _resumes(w, how, sid, turn, lambda: store.set_permission_mode(sid, "bypassPermissions"))
    assert got == [["bypassPermissions", "None", "ambient"]]
    # Nor does a resume's timer outlive its run: it marked the ended turn declined a minute later, in the next test's database.
    assert _until(lambda: not [t for t in threading.enumerate() if getattr(t, "function", None) is runner._resume_declined])  # noqa: SLF001


@pytest.mark.parametrize("cause,change,runs", [(True, None, 1), (True, "looser", 0), (True, "tighter", 0), (False, "looser", 1)])
@pytest.mark.parametrize("by", ["mystical:goal", "mystical:checks-passed", "mystical:wait"])
def test_what_it_left_for_later_keeps_the_settings(cut, by, cause, change, runs):
    """Also with a turn of the desktop's in between. What came from no such turn is held to nothing."""
    w = cut
    sid, turn = _approved(w, "restart")
    _ended(w, turn)
    _over(sid)
    if change:
        CHANGES[change](w, sid)
    queue_manager.enqueue(sid, text="later", prompt="later", images=[], model=None, effort=None, permission_mode=None, width=None,
                          sel=[], surface="goal", chat_id=CHAT, project="/shop", sent_by=by, cause=turn if cause else "")
    assert _queue_over(sid)[-1]["status"] == ("done" if runs else "failed")
    assert [x["told"] for x in _lines(w)[1:]] == ["later"] * runs


@pytest.mark.resumes
def test_another_chat_has_settings_of_its_own(cut):
    w = cut
    sid, turn = _approved(w, "crash")
    other = chat(w, w.shop)
    hold = store.held_turn(run_target.pass_on(turn, store.get_session(other)))
    assert hold["own"][0] == other and "runs" not in hold and "runs" in store.held_turn(turn)
    LATER["phone removed"](w, sid)
    _ended(w, turn)


# ── after its start ──────────────────────────────────────────────────────────


def test_what_it_was_read_as_counts_for_its_start_alone(read):
    """Feedback on a page is there to change that page: the turn that does so goes on as any (its flow's next step,
    its carry-on), and only a chat that moved doesn't."""
    w = read
    sid = _chat(w)
    assert _yes(w, sid, _look(w, sid, design=True))[0] == 200
    ran(w)
    job = runner._latest_jobs()[sid]  # noqa: SLF001
    _edit(w, "two")
    assert not runner._went_elsewhere(job)  # noqa: SLF001
    _over(sid)                              # the queue's next turn can begin before that is asked
    assert not runner._went_elsewhere(job)  # noqa: SLF001
    move(sid, "/shop", w.shop)
    assert runner._went_elsewhere(job)  # noqa: SLF001


@pytest.mark.resumes
def test_a_resumed_one_goes_on_too_once_another_turn_began(cut):
    w = cut
    sid, turn = _approved(w, "crash")
    assert _resumes(w, "crash", sid, turn) == [SAME]
    job = runner._latest_jobs()[sid]  # noqa: SLF001
    _over(sid)
    assert not runner._went_elsewhere(job)  # noqa: SLF001
    CHANGES["looser"](w, sid)
    assert runner._went_elsewhere(job)  # noqa: SLF001

