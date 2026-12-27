"""A held message that runs only if the chat still is what its person read (bridge/only_if.py).

On test_send_target's invented desktops. Nothing changes the place here: each case changes the turn, the
settings or the page, and looks at what an agent really got and in which mode. The first test shows what
a message without a condition does with the same changes, which stays as it is.
Run: python -m pytest tests/test_only_if.py -q"""

import json
import os
import sys
import time
import uuid

import pytest

from bridge import accounts, design_board, experimental, gitlevel, only_if, profiles, run_target, runner, store, tool_policy
from tests.test_held_work import _building, _go, desk  # noqa: F401
from tests.test_send_target import AGENT, CHAT, _direct, _sql, away, chat, parked, phone, quiet, ran, send, shown, world  # noqa: F401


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
