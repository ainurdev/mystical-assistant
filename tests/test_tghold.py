"""bridge/tghold.py: one bot token on two machines. One holds the bot, the other
stands by quietly and takes over when the first goes quiet, never fighting it for
getUpdates (which made each take the other's messages at random)."""

import importlib
import io
import json
import os
import threading
import urllib.parse
from types import SimpleNamespace

import pytest

from bridge import config, state, telegram, tghold

CONFLICT = {"ok": False, "error_code": 409,
            "description": "Conflict: terminated by other getUpdates request; "
                           "make sure that only one bot instance is running"}


class _Clock:
    def __init__(self):
        self.t = 1_000_000.0

    def time(self):
        return self.t

    def sleep(self, s):
        self.t += s


class _Event:
    def __init__(self, clock):
        self.clock, self.flag = clock, False

    def wait(self, timeout=None):
        self.clock.t += timeout or 0
        return self.flag

    def set(self):
        self.flag = True

    def clear(self):
        self.flag = False


@pytest.fixture
def hold(monkeypatch):
    importlib.reload(tghold)
    for f in (tghold._file(), tghold._file() + ".tmp"):
        if os.path.exists(f):
            os.remove(f)
    clock = _Clock()
    monkeypatch.setattr(tghold, "time", clock)
    monkeypatch.setattr(tghold, "_wake", _Event(clock))
    monkeypatch.setattr(tghold.random, "uniform", lambda a, b: a)
    monkeypatch.setattr(tghold, "_name", lambda: "mac")
    monkeypatch.setattr(telegram, "standby", False)
    polls, looks, notes = [], [], []

    def get_updates(offset):
        polls.append(offset)
        step = h.polls.pop(0)
        if step == "409":
            telegram.refusal = CONFLICT
            clock.t += 0.5
            return []
        if step == "webhook":
            telegram.refusal = {"ok": False, "error_code": 409, "description":
                                "Conflict: can't use getUpdates method while webhook is active"}
            return []
        telegram.refusal = None
        clock.t += 1
        return step

    def poll(offset=None, timeout=0, limit=None):
        looks.append({"offset": offset, "timeout": timeout, "limit": limit})
        if timeout == 0:
            return {"ok": True, "result": []}
        step = h.looks.pop(0)
        if step == "there":
            clock.t += 1
            return CONFLICT
        if step == "quiet":
            clock.t += timeout
            return {"ok": True, "result": []}
        if step == "net":
            return {"ok": False, "error_code": 0, "description": "down"}
        clock.t += 0.2
        return {"ok": True, "result": [{"update_id": step}]}

    monkeypatch.setattr(telegram, "get_updates", get_updates)
    monkeypatch.setattr(telegram, "poll", poll)
    h = SimpleNamespace(clock=clock, polls=[], looks=[], poll_calls=polls, look_calls=looks, notes=notes,
                        on_hold=notes.append)
    yield h
    for f in (tghold._file(), tghold._file() + ".tmp"):
        if os.path.exists(f):
            os.remove(f)
    importlib.reload(tghold)


def _write(d):
    with open(tghold._file(), "w") as f:
        json.dump(d, f)


def _saved():
    with open(tghold._file()) as f:
        return json.load(f)


def test_a_lone_bridge_polls_as_before_and_one_conflict_changes_nothing(hold):
    tghold.boot(hold.on_hold)
    hold.polls = [[{"update_id": 1}], "409", [{"update_id": 2}]]
    assert tghold.updates(0) == [{"update_id": 1}]
    assert hold.notes == [""]                       # the hello ran, with nothing to tell the chat
    assert tghold.updates(2) == []
    assert tghold.updates(2) == [{"update_id": 2}]
    st = tghold.status()
    assert st["role"] == "holding" and st["shared"] and not telegram.standby
    assert _saved()["shared"] is True
    assert hold.look_calls == []


def test_another_machine_polling_without_letup_makes_this_one_stand_by(hold, monkeypatch):
    tghold.boot(hold.on_hold)
    hold.polls = ["409"] * tghold.CONFLICTS
    for _ in range(tghold.CONFLICTS):
        tghold.updates(5)
    assert tghold.status()["role"] == "standby" and telegram.standby
    # The first look comes YIELD_WAIT later; until then nothing reaches Telegram.
    tghold.updates(5)
    assert hold.look_calls == []


def test_standing_by_sends_nothing_but_reads_go_through(monkeypatch, tmp_path):
    asked = []

    class _R(io.BytesIO):
        def __enter__(self): return self
        def __exit__(self, *a): return False

    def opener(req, timeout=None):
        asked.append(req.full_url.rsplit("/", 1)[-1])
        return _R(b'{"ok": true, "result": {"username": "bot"}}')
    monkeypatch.setattr(telegram, "urlopen", opener)
    monkeypatch.setattr(telegram, "standby", True)
    assert telegram.tg("sendMessage", chat_id=1, text="hi") is None
    telegram.send(1, "hi")
    pic = tmp_path / "p.png"
    pic.write_bytes(b"x")
    assert telegram.send_photo(1, str(pic)) is False
    assert telegram.send_document(1, str(pic), "p.png") is False
    assert asked == []
    assert telegram.tg("getMe") == {"username": "bot"}
    assert asked == ["getMe"]


def test_a_standby_that_finds_the_holder_keeps_standing_by(hold):
    _write({"shared": True, "role": "standby", "at": 0})
    tghold.boot(hold.on_hold)
    assert tghold.status()["role"] == "standby" and not tghold.status()["checked"]
    hold.looks = ["there"]
    assert tghold.updates(0) == []
    st = tghold.status()
    assert st["role"] == "standby" and st["checked"] and st["other_lately"]
    # A look confirms nothing and leaves the holder's update list alone.
    assert hold.look_calls == [{"offset": None, "timeout": tghold.LOOK_POLL, "limit": 1}]
    tghold.updates(0)                               # the next look is LOOK_EVERY away
    assert len(hold.look_calls) == 1 and hold.poll_calls == []


def test_a_quiet_bot_is_taken_only_once_it_stays_quiet_longer_than_a_restart(hold):
    _write({"shared": True, "role": "standby", "at": 0})
    tghold.boot(hold.on_hold)
    hold.looks = ["there", "quiet", "quiet"]
    tghold.updates(0)                               # the holder is there
    while len(hold.look_calls) < 2:
        tghold.updates(0)
    assert tghold.status()["role"] == "standby"     # one quiet look could be its restart
    quiet_at = hold.clock.t
    while len(hold.look_calls) < 3:
        tghold.updates(0)
    assert hold.clock.t - quiet_at >= tghold.QUIET_FOR - tghold.LOOK_POLL
    assert tghold.status()["role"] == "holding" and not telegram.standby
    assert hold.notes == ["📡 mac answers this chat now. /machine to hand it to your other machine."]


def test_the_holder_coming_back_between_two_quiet_looks_keeps_this_one_standing_by(hold):
    _write({"shared": True, "role": "standby", "at": 0})
    tghold.boot(hold.on_hold)
    hold.looks = ["there", "quiet", "there", "quiet"]
    while len(hold.look_calls) < 4:
        tghold.updates(0)
    assert tghold.status()["role"] == "standby"


def test_a_cold_start_on_a_shared_bot_looks_once_then_holds(hold):
    _write({"shared": True, "role": "holding", "at": hold.clock.t - tghold.RECENT - 1})
    tghold.boot(hold.on_hold)
    assert telegram.standby                         # nothing goes out before the look
    hold.looks = ["quiet"]
    tghold.updates(0)
    assert tghold.status()["role"] == "holding"
    assert hold.notes and "mac answers this chat now" in hold.notes[0]


def test_a_quick_restart_of_the_holder_holds_right_away(hold):
    _write({"shared": True, "role": "holding", "at": hold.clock.t - 5})
    tghold.boot(hold.on_hold)
    hold.polls = [[]]
    tghold.updates(0)
    assert hold.notes == [""] and hold.poll_calls == [0] and hold.look_calls == []


def test_stopping_records_the_role_for_a_restart(hold):
    tghold.boot(hold.on_hold)
    tghold.stop()
    assert _saved()["role"] == "holding" and _saved()["at"] > 0


def test_an_update_nobody_confirms_means_nobody_holds_the_bot(hold):
    _write({"shared": True, "role": "standby", "at": 0})
    tghold.boot(hold.on_hold)
    hold.looks = [7] * 10
    tghold.updates(0)
    assert tghold.status()["role"] == "holding"
    assert hold.notes and "answers this chat now" in hold.notes[0]


def test_an_update_someone_confirms_means_the_holder_is_there(hold):
    _write({"shared": True, "role": "standby", "at": 0})
    tghold.boot(hold.on_hold)
    hold.looks = [7, 7, 8]
    tghold.updates(0)
    assert tghold.status()["role"] == "standby" and tghold.status()["checked"]


def test_a_failed_look_tries_again_soon(hold):
    _write({"shared": True, "role": "standby", "at": 0})
    tghold.boot(hold.on_hold)
    hold.looks = ["net", "there"]
    tghold.updates(0)
    assert not tghold.status()["checked"]
    while len(hold.look_calls) < 2:
        tghold.updates(0)
    assert tghold.status()["checked"]


def test_hand_over_confirms_what_was_answered_and_takes_it_back_if_nobody_comes(hold):
    tghold.boot(hold.on_hold)
    hold.polls = [[{"update_id": 10}]]
    tghold.updates(0)
    tghold.hand_over()                              # the /machine tap, on the poll thread
    assert hold.look_calls == []                    # nothing until the loop comes round
    tghold.updates(11)
    assert hold.look_calls == [{"offset": 11, "timeout": 0, "limit": 1}]
    assert tghold.status()["role"] == "standby" and tghold.status()["handing"]
    handed = hold.clock.t
    hold.looks = ["quiet"]
    while tghold.status()["role"] == "standby":
        tghold.updates(11)
    assert hold.clock.t - handed >= tghold.HANDOFF_WAIT
    assert hold.notes[-1] == "📡 No other machine took over, so mac answers this chat again."


def test_hand_over_to_a_machine_that_takes_it_stays_standing_by(hold):
    tghold.boot(hold.on_hold)
    hold.polls = [[]]
    tghold.updates(3)
    tghold.hand_over()
    tghold.updates(3)
    hold.looks = ["there"]
    while not tghold.status()["checked"]:
        tghold.updates(3)
    st = tghold.status()
    assert st["role"] == "standby" and not st["handing"]


def test_hand_over_from_the_dashboard_ends_the_long_poll_at_once(hold):
    tghold.boot(hold.on_hold)
    hold.polls = [[]]
    tghold.updates(42)
    t = threading.Thread(target=tghold.hand_over)
    t.start()
    t.join()
    assert hold.look_calls == [{"offset": 42, "timeout": 0, "limit": 1}]
    hold.polls = ["409"]                            # what that confirm did to the poll in flight
    tghold.updates(42)
    assert tghold.status()["role"] == "standby" and tghold.status()["handing"]


def test_answer_here_holds_through_the_fight_and_flags_a_holder_that_never_lets_go(hold):
    _write({"shared": True, "role": "standby", "at": 0})
    tghold.boot(hold.on_hold)
    tghold.take()
    tghold.updates(0)
    assert tghold.status()["role"] == "holding"
    assert "answers this chat now" in hold.notes[-1]
    took = hold.clock.t
    hold.polls = ["409"] * 1000                     # the other machine polls without letup
    while hold.clock.t < took + tghold.FORCE - 1:
        tghold.updates(0)
        assert tghold.status()["role"] == "holding"  # FORCE: it doesn't give way yet
    while tghold.status()["role"] == "holding":
        tghold.updates(0)
    assert hold.clock.t < took + tghold.FORCE + 5
    assert tghold.status()["refused"]


def test_a_holder_back_from_a_sleep_looks_before_polling(hold):
    tghold.boot(hold.on_hold)
    hold.polls = ["409", []]                        # shared now
    tghold.updates(0)
    tghold.updates(0)
    hold.clock.t += 3 * 3600
    hold.looks = ["there"]
    tghold.updates(0)
    assert len(hold.poll_calls) == 2
    tghold.updates(0)
    assert tghold.status()["role"] == "standby" and tghold.status()["checked"]


def test_a_holder_back_from_a_sleep_with_nobody_else_carries_on_quietly(hold):
    tghold.boot(hold.on_hold)
    hold.polls = ["409", []]
    tghold.updates(0)
    tghold.updates(0)
    hold.clock.t += 3 * 3600
    hold.looks = ["quiet"]
    tghold.updates(0)
    tghold.updates(0)
    assert tghold.status()["role"] == "holding" and hold.notes == ["", ""]


def test_a_webhook_is_no_other_machine(hold):
    tghold.boot(hold.on_hold)
    hold.polls = ["webhook"] * (tghold.CONFLICTS + 2)
    for _ in range(tghold.CONFLICTS + 2):
        tghold.updates(0)
    st = tghold.status()
    assert st["role"] == "holding" and st["webhook"] and not st["shared"]


def test_an_answer_here_that_lands_mid_look_is_spent_by_the_hold_the_look_makes(hold, monkeypatch):
    _write({"shared": True, "role": "standby", "at": 0})
    tghold.boot(hold.on_hold)

    def poll(offset=None, timeout=0, limit=None):
        tghold.take()                               # the dashboard's tap, while the look runs
        hold.clock.t += timeout
        return {"ok": True, "result": []}
    monkeypatch.setattr(telegram, "poll", poll)
    tghold.updates(0)
    assert tghold.status()["role"] == "holding"
    hold.polls = ["409"] * tghold.CONFLICTS
    for _ in range(tghold.CONFLICTS):
        tghold.updates(0)
    assert tghold.status()["role"] == "standby"     # no FORCE: that tap was spent
    tghold.updates(0)                               # a tap still pending would take the bot here
    assert tghold.status()["role"] == "standby"


def test_two_machines_looking_now_and_then_never_add_up_to_a_fight(hold):
    tghold.boot(hold.on_hold)
    for _ in range(4):                              # two standbys' looks, as close as their jitter allows
        hold.polls = ["409", [], []]
        for _ in range(3):
            tghold.updates(0)
    assert tghold.status()["role"] == "holding"


def test_no_token_is_off(hold, monkeypatch):
    monkeypatch.setattr(config, "TOKEN", "")
    assert tghold.status()["role"] == "off"
    assert tghold.take()["role"] == "off" and tghold.hand_over()["role"] == "off"


def test_machine_text_offers_the_hand_over_only_with_a_machine_standing_by(hold):
    tghold.boot(hold.on_hold)
    said, kb = tghold.machine_text()
    assert "No other machine has used this bot" in said and kb is None
    hold.polls = ["409"]
    tghold.updates(0)
    said, kb = tghold.machine_text()
    assert "stands by" in said and kb["inline_keyboard"][0][0]["callback_data"] == "tgh:hand"
    hold.clock.t += tghold.SEEN_LATELY + 1
    said, kb = tghold.machine_text()
    assert "hasn't been seen since" in said and kb is None


# --- the client ---------------------------------------------------------------

def test_get_updates_keeps_the_refusal_and_waits_out_a_429(monkeypatch):
    slept = []
    monkeypatch.setattr(telegram, "_api", lambda url, params=None, timeout=30: {
        "ok": False, "error_code": 429, "description": "Too Many Requests",
        "parameters": {"retry_after": 7}})
    monkeypatch.setattr(telegram.time, "sleep", slept.append)
    assert telegram.get_updates(0) == []
    assert telegram.refusal["error_code"] == 429 and slept == [7]
    monkeypatch.setattr(telegram, "_api", lambda url, params=None, timeout=30: {"ok": True, "result": []})
    telegram.get_updates(0)
    assert telegram.refusal is None


def test_a_look_names_no_offset_and_no_update_list(monkeypatch):
    urls = []
    monkeypatch.setattr(telegram, "_api", lambda url, params=None, timeout=30: urls.append(url) or {"ok": True})
    telegram.poll(timeout=10, limit=1)
    q = urllib.parse.parse_qs(urllib.parse.urlsplit(urls[0]).query)
    assert q == {"timeout": ["10"], "limit": ["1"]}


def test_a_look_that_cannot_reach_telegram_says_so(monkeypatch):
    def boom(url, params=None, timeout=30):
        raise OSError("down")
    monkeypatch.setattr(telegram, "_api", boom)
    assert telegram.poll(timeout=10) == {"ok": False, "error_code": 0, "description": "down"}


# --- the surfaces -------------------------------------------------------------

def test_taking_the_bot_points_the_panel_button_here_and_tells_the_chat(monkeypatch):
    import claude_telegram_bridge as entry
    calls, said = [], []
    monkeypatch.setattr(entry, "tg", lambda method, **p: calls.append((method, p)) or ({"username": "b"} if method == "getMe" else True))
    monkeypatch.setattr(entry, "send", lambda chat, text, *a, **k: said.append((chat, text)))
    monkeypatch.setattr(entry.onboard, "ensure_profile", lambda token: [])
    monkeypatch.setattr(entry, "set_commands", lambda cmds: True)
    monkeypatch.setattr(state, "miniapp_url", "https://here.trycloudflare.com")
    entry._on_hold("📡 mac answers this chat now.")
    buttons = [p for m, p in calls if m == "setChatMenuButton"]
    assert [b["chat_id"] for b in buttons] == [555]
    assert json.loads(buttons[0]["menu_button"])["web_app"]["url"] == "https://here.trycloudflare.com"
    assert said == [(555, "📡 mac answers this chat now.")]
    said.clear()
    entry._on_hold("")
    assert said == []


def test_the_machine_command_and_its_hand_over_button(hold, monkeypatch):
    from bridge import dispatch, store
    store.init()
    sent, edits, answers = [], [], []
    monkeypatch.setattr(dispatch, "send", lambda chat, text, kb=None, **k: sent.append((text, kb)))
    monkeypatch.setattr(dispatch, "edit", lambda chat, msg, text, *a, **k: edits.append(text))
    monkeypatch.setattr(dispatch, "answer_cb", lambda cb_id, text="": answers.append(text))
    tghold.boot(hold.on_hold)
    hold.polls = ["409"]
    tghold.updates(0)
    dispatch.on_message({"chat": {"id": 555}, "text": "/machine"})
    assert "stands by" in sent[-1][0] and sent[-1][1]
    handed = []
    monkeypatch.setattr(tghold, "hand_over", lambda: handed.append(True))
    dispatch.handle_callback({"id": "cb", "data": "tgh:hand", "message": {"chat": {"id": 555}, "message_id": 9}})
    assert handed == [True] and answers == ["Handing over"] and "Handing over" in edits[-1]
    assert "/machine" in dispatch.HELP and "machine" in [c for c, _ in dispatch.menu()]
