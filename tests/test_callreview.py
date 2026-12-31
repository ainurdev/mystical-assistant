"""bridge/callreview.py: the review after a laggy Osanwe call (docs/superpowers/specs/call-review.md).

Tested at its one seam: tick(now) reads the call server's log and Telegram gets a message, or not.
Rivendell's log read, Telegram's send and this Mac's Firefox are the fakes; the last tests hold those edges. Names and addresses are made up."""

import json
import os
import re
import threading
import time
import types
from contextlib import closing
from datetime import datetime, timezone

import pytest

from bridge import callreview, config, dispatch, notices, rivendell, store, telegram

ME, HER = "u_me", "u_her"
WIFI, VPN, CAFE = "203.0.113.7", "198.51.100.9", "192.0.2.44"
T0 = 1_798_700_000.0          # the call's first second
IP = re.compile(r"\d+\.\d+\.\d+\.\d+")


class Log:
    """The LiveKit service's log, answering a search the way Rivendell does."""

    def __init__(self):
        self.lines, self.now, self.asked, self.down = [], T0, [], None

    def add(self, at, msg, who=ME, pid="PA_1", room="den", **more):
        stamp = datetime.fromtimestamp(at, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        self.lines.append({"timestamp": stamp, "payload": {
            "msg": msg, "participant": who, "participantID": pid, "room": room, **more}})

    def join(self, at, browser="Firefox", os_="Mac OS X", **k):
        self.add(at, "starting RTC session", participantInit={"Client": {"browser": browser, "os": os_}}, **k)

    def pair(self, at, proto, addr, **k):
        self.add(at, "ice reconnected or switched pair", transport="PUBLISHER",
                 newPair={"remoteProtocol": proto, "remoteAddress": addr}, **k)

    def fall_back(self, at, **k):
        self.add(at, "short ice connection", **k)
        self.add(at, "setting ICE config", iceConfig={"preferenceSubscriber": "ICT_TCP", "preferencePublisher": "ICT_TCP"}, **k)

    def resume(self, at, **k):
        self.add(at, "resuming RTC session", **k)

    def late(self, at, seconds, mime="audio/opus", rate=48000, **k):
        self.add(at, "received sender report, clock skew against media path", mime=mime, diffFirst=-int(seconds * rate), **k)

    def leave(self, at, dur, **k):
        self.add(at, "participant closing", sessionDuration=dur, reason="CLIENT_REQUEST_LEAVE", **k)

    def read(self, service_id, search, hours, instance=""):
        self.asked.append(search)
        if self.down:
            raise rivendell.TasksError("unreachable", self.down)
        since = self.now - hours * 3600
        return [ln for ln in self.lines if search in json.dumps(ln)
                and since <= datetime.fromisoformat(ln["timestamp"].replace("Z", "+00:00")).timestamp() <= self.now]


@pytest.fixture
def world(monkeypatch, tmp_path):
    store.init()
    with closing(store._connect()) as c:
        c.execute("DELETE FROM notices")
    store.set_setting("notify_prefs", None)
    log, sent = Log(), []
    monkeypatch.setattr(config, "BRIDGE_DB", str(tmp_path / "bridge.db"))
    monkeypatch.setattr(config, "BASE_PATH", str(tmp_path))
    monkeypatch.setattr(config, "NOTIFY_ENABLE", True)
    store.init()
    os.makedirs(tmp_path / "proj")
    (tmp_path / "call_review.json").write_text(json.dumps({"service_id": "svc", "identity": ME, "project": "proj"}))
    monkeypatch.setattr(rivendell, "service_logs", log.read)
    monkeypatch.setattr(telegram, "send", lambda chat, text, kb=None, **k: sent.append((text, kb)) or {"message_id": 1})
    monkeypatch.setattr(callreview, "firefox_fix", lambda start: "unsure")
    log.sent = sent
    yield log


def tick(log, at):
    log.now = at
    callreview.tick(at)


def arm(log):
    """The first look only learns: calls from before it are never reviewed."""
    tick(log, T0 - 600)


def cut(log, t=T0, leave=2580, **k):
    """The known bug: UDP straight out of Wi-Fi, cut 11 s in, then TCP inside the VPN."""
    log.join(t, **k)
    log.pair(t + 1, "udp", WIFI, **k)
    log.fall_back(t + 11, **k)
    log.resume(t + 12, **k)
    log.pair(t + 12, "tcp", VPN, **k)
    log.leave(t + leave, leave - 13, **k)          # LiveKit counts from when you are heard, not from joining


def only(log):
    assert len(log.sent) == 1, log.sent
    return log.sent[0]


def test_a_cut_direct_path_is_reviewed_once_you_have_been_off_five_minutes(world):
    arm(world)
    cut(world)
    world.late(T0 + 1900, 17.1)
    tick(world, T0 + 2580 + 240)
    assert world.sent == []
    tick(world, T0 + 2580 + 301)
    text, kb = only(world)
    assert "den" in text and "43 min" in text and "Firefox on Mac" in text
    assert "11 s in" in text
    assert "UDP, direct, then TCP, through the VPN" in text
    assert "1 reconnect" in text and "17 s late" in text
    assert "direct Wi-Fi path was cut" in text
    assert kb is None
    tick(world, T0 + 2580 + 700)
    assert len(world.sent) == 1


def test_a_good_call_says_nothing(world):
    arm(world)
    world.join(T0)
    world.pair(T0 + 1, "udp", VPN)
    world.resume(T0 + 300)                                  # one reconnect is a hiccup
    world.late(T0 + 900, 1.9)
    world.late(T0 + 900, 2.5, mime="video/VP8", rate=90000)   # only sound counts
    world.leave(T0 + 1800, 1800)
    tick(world, T0 + 2200)
    assert world.sent == [] and notices.feed() == []


def test_a_call_under_a_minute_says_nothing(world):
    arm(world)
    cut(world, leave=50)
    tick(world, T0 + 500)
    assert world.sent == []


def test_a_leave_and_rejoin_is_one_call_and_the_review_waits_for_the_last_leave(world):
    arm(world)
    cut(world, leave=600)
    world.join(T0 + 700, pid="PA_2")
    world.pair(T0 + 701, "tcp", VPN, pid="PA_2")
    tick(world, T0 + 1000)
    assert world.sent == []                                 # back in the room
    world.leave(T0 + 1300, 600, pid="PA_2")
    tick(world, T0 + 1700)
    assert "22 min" in only(world)[0]


def test_a_long_day_of_looks_every_five_minutes_reviews_each_call_once(world):
    """A joining is searched further back than a look ago, so its leaving has to be too."""
    arm(world)
    cut(world, leave=600)                                   # rejoined at once, for five hours
    world.join(T0 + 700, pid="PA_2")
    world.leave(T0 + 18700, 18000, pid="PA_2")
    cut(world, t=T0 + 30000, leave=600, pid="PA_3")         # hours later, in the same room
    for i in range(130):
        tick(world, T0 + i * 300)
    assert [m[0].split(" (")[1].split(")")[0] for m in world.sent] == ["312 min", "10 min"]


def test_somebody_elses_laggy_call_is_not_yours(world):
    arm(world)
    cut(world, who=HER, pid="PA_9")
    tick(world, T0 + 3000)
    assert world.sent == []


def test_others_dropping_in_the_same_minute_points_at_the_server(world):
    arm(world)
    cut(world)
    world.resume(T0 + 30, who=HER, pid="PA_9")
    tick(world, T0 + 3000)
    assert "server" in only(world)[0].split("Likely cause:")[1]


def test_slow_vpn(world):
    arm(world)
    cut(world, leave=120)                                   # teaches which address is the VPN's
    tick(world, T0 + 500)
    t = T0 + 9000
    world.join(t, pid="PA_2")
    world.pair(t + 1, "udp", VPN, pid="PA_2")
    world.late(t + 60, 5, pid="PA_2")
    world.leave(t + 600, 600, pid="PA_2")
    tick(world, t + 1000)
    text, kb = world.sent[-1]
    assert "UDP, through the VPN" in text and "VPN was slow" in text and kb is None


def test_a_call_that_starts_on_the_slow_route_after_one_that_fell_back(world):
    arm(world)
    cut(world, leave=120)
    tick(world, T0 + 500)
    t = T0 + 1200
    world.join(t, pid="PA_2")
    world.fall_back(t, pid="PA_2")
    world.pair(t + 1, "tcp", VPN, pid="PA_2")
    world.leave(t + 600, 600, pid="PA_2")
    tick(world, t + 1000)
    assert "left over" in world.sent[-1][0]


def phone_call(log):
    log.join(T0, browser="Safari", os_="iOS")
    log.pair(T0 + 1, "udp", CAFE)
    log.resume(T0 + 60)
    log.resume(T0 + 90)
    log.leave(T0 + 600, 600)


def test_no_known_cause_says_so_with_a_button_that_starts_an_investigation(world):
    arm(world)
    phone_call(world)
    tick(world, T0 + 1000)
    text, kb = only(world)
    assert "can't tell" in text and "No known cause" in text
    button = kb["inline_keyboard"][0][0]
    assert button["text"] == "Investigate"
    case = callreview.take(button["callback_data"].split(":", 1)[1])
    assert case["cwd"].endswith("proj") and "reconnected" in case["prompt"]
    assert not IP.search(case["prompt"])
    assert callreview.take(button["callback_data"].split(":", 1)[1]) is None   # one tap, one session


@pytest.mark.parametrize("state,words", [
    ("missing", "put it back"), ("stale", "Restart Firefox"),
    ("unsure", "next call"), ("failed", "didn't help")])
def test_the_advice_follows_the_firefox_fix(world, monkeypatch, state, words):
    monkeypatch.setattr(callreview, "firefox_fix", lambda start: state)
    arm(world)
    cut(world)
    tick(world, T0 + 3000)
    text, kb = only(world)
    assert words in text.split("What to do:")[1]
    assert bool(kb) == (state == "failed")


def test_no_address_reaches_the_message_the_bell_or_the_log(world, capsys):
    arm(world)
    cut(world)
    phone = T0 + 8000
    world.join(phone, pid="PA_2", browser="Safari", os_="iOS")
    world.pair(phone + 1, "udp", CAFE, pid="PA_2")
    world.fall_back(phone + 9, pid="PA_2")
    world.leave(phone + 600, 600, pid="PA_2")
    tick(world, T0 + 3000)
    tick(world, phone + 1000)
    assert len(world.sent) == 2
    out = capsys.readouterr()
    assert not IP.search(json.dumps([world.sent, notices.feed()]) + out.out + out.err)


def test_settings_can_turn_the_message_off(world):
    notices.set_prefs({"events": {"calls": {"tg": "off"}}})
    arm(world)
    cut(world)
    tick(world, T0 + 3000)
    assert world.sent == [] and len(notices.feed()) == 1


def test_quiet_hours_hold_the_whole_review_until_they_end(world, monkeypatch):
    night = [True]
    monkeypatch.setattr(notices, "quiet", lambda *a, **k: night[0])
    arm(world)
    phone_call(world)
    tick(world, T0 + 1000)
    tick(world, T0 + 1300)
    assert world.sent == []
    row, = notices.feed()
    assert row["kind"] == "call_lag" and "Investigate" not in row["body"]    # the bell has no such button
    assert notices.held(0, T0 * 2) == []                    # the digest's line would say it twice
    night[0] = False
    tick(world, T0 + 9 * 3600)
    assert "Tap Investigate" in only(world)[0]


def test_two_calls_that_overlap_are_both_reviewed(world):
    arm(world)
    cut(world, leave=3000)
    cut(world, t=T0 + 600, leave=1200, pid="PA_2", room="attic")
    tick(world, T0 + 9000)
    assert sorted(m[0].split("\n")[1].split(" ")[0] for m in world.sent) == ["attic", "den"]


def test_a_stay_the_server_never_closed_ends_when_you_join_again(world):
    arm(world)
    world.join(T0)
    world.pair(T0 + 1, "udp", WIFI)
    cut(world, t=T0 + 900, leave=600, pid="PA_2")
    tick(world, T0 + 1900)
    only(world)


def test_a_crash_while_sending_leaves_one_bell_row_and_a_working_button(world, monkeypatch):
    seen = []

    def tapped_at_once(chat, text, kb=None, **k):
        seen.append(callreview.take(kb["inline_keyboard"][0][0]["callback_data"].split(":", 1)[1]))
        raise KeyboardInterrupt
    monkeypatch.setattr(telegram, "send", tapped_at_once)
    arm(world)
    phone_call(world)
    with pytest.raises(KeyboardInterrupt):
        tick(world, T0 + 1000)
    assert seen[0]["prompt"]
    monkeypatch.setattr(telegram, "send", lambda *a, **k: {"message_id": 1})
    tick(world, T0 + 1300)
    assert len(notices.feed()) == 1


def test_a_fallback_that_stayed_off_the_vpn_is_not_blamed_on_it(world):
    arm(world)
    cut(world, leave=120)
    tick(world, T0 + 500)
    t = T0 + 9000
    world.join(t, pid="PA_2", browser="Safari", os_="iOS")
    world.pair(t + 1, "udp", WIFI, pid="PA_2")
    world.fall_back(t + 11, pid="PA_2")
    world.pair(t + 12, "tcp", WIFI, pid="PA_2")
    world.leave(t + 600, 580, pid="PA_2")
    tick(world, t + 1000)
    assert "No known cause" in world.sent[-1][0]


def test_a_message_telegram_refused_goes_out_at_the_next_look(world, monkeypatch):
    ok = telegram.send
    arm(world)
    cut(world)
    monkeypatch.setattr(telegram, "send", lambda *a, **k: None)
    tick(world, T0 + 3000)
    monkeypatch.setattr(telegram, "send", ok)
    tick(world, T0 + 3300)
    only(world)
    assert len(notices.feed()) == 1


def test_a_day_without_the_log_is_said_once_and_a_night_asleep_is_not(world):
    arm(world)
    world.down = "unreachable: timed out"
    tick(world, T0)
    tick(world, T0 + 90000)                                 # asleep in between: two tries aren't a day of them
    assert world.sent == []
    for i in range(1, 40):
        tick(world, T0 + 90000 + i * 300)
    assert "can't read" in only(world)[0]
    world.down = None
    tick(world, T0 + 110000)
    assert len(world.sent) == 1


def test_a_call_missed_while_the_log_was_down_is_still_reviewed(world):
    arm(world)
    cut(world)
    world.down = "unreachable"
    tick(world, T0 + 3000)
    world.down = None
    tick(world, T0 + 9 * 3600)
    only(world)


def test_calls_from_before_the_first_look_stay_quiet(world):
    cut(world)
    tick(world, T0 + 9000)
    tick(world, T0 + 9300)
    assert world.sent == []


def test_without_its_settings_nothing_runs(world, tmp_path):
    (tmp_path / "call_review.json").unlink()
    tick(world, T0)
    assert world.asked == []
    assert "calls" not in notices.prefs()["events"]         # and Settings has no row for it


# --- the edges the tests above fake ------------------------------------------------

@pytest.mark.parametrize("pref,began,want", [
    (None, 0, "missing"), ('// user_pref("%s", true);', 0, "missing"), ('user_pref("%s", true);', -100, "stale"),
    ('user_pref("%s", true);', 100, "failed"), ('user_pref("%s", true);', 900, "unsure"), ('user_pref("%s", true);', None, "unsure")])
def test_firefox_fix(monkeypatch, tmp_path, pref, began, want):
    written = 1_798_700_000
    monkeypatch.setattr(callreview, "FIREFOX", str(tmp_path))
    if pref:
        os.makedirs(tmp_path / "Profile")
        (tmp_path / "Profile" / "user.js").write_text(pref % callreview.PREF)
        os.utime(tmp_path / "Profile" / "user.js", (written, written))
    ps = "Thu Dec 31 03:26:35 2026     /sbin/launchd\n"
    if began is not None:
        ps += f"{time.strftime('%a %b %d %H:%M:%S %Y', time.localtime(written + began))}     {tmp_path}/Firefox.app/Contents/MacOS/firefox -no-remote\n"
    monkeypatch.setattr(callreview.subprocess, "run", lambda *a, **k: types.SimpleNamespace(stdout=ps))
    assert callreview.firefox_fix(written + 500) == want


def test_service_logs_reads_every_page_from_the_first_link(monkeypatch):
    pages = {None: {"lines": [1, 2], "olderPageToken": "p2"}, "p2": {"lines": [3]}}
    monkeypatch.setattr(rivendell, "_workers", {"one": "W"})
    monkeypatch.setattr(rivendell, "_tool", lambda w, name, args: pages[args.get("pageToken")])
    assert rivendell.service_logs("svc", "x", 2) == [1, 2, 3]
    monkeypatch.setattr(rivendell, "_workers", {})
    with pytest.raises(rivendell.TasksError):
        rivendell.service_logs("svc", "x", 2)


def test_the_investigate_tap_starts_one_session_with_the_timeline(world, monkeypatch):
    started, said = [], []
    monkeypatch.setattr(dispatch, "answer_cb", lambda cid, text="": said.append(text))
    monkeypatch.setattr(dispatch, "edit_markup", lambda *a: None)
    monkeypatch.setattr(dispatch.tglive, "start", lambda chat, sess, prompt, **k: started.append((sess["cwd"], prompt)))
    arm(world)
    phone_call(world)
    tick(world, T0 + 1000)
    data = only(world)[1]["inline_keyboard"][0][0]["callback_data"]
    for _ in range(2):
        dispatch.handle_callback({"id": "c", "data": data, "message": {"message_id": 1, "chat": {"id": 555}}})
        for th in [x for x in threading.enumerate() if x.name.startswith("Thread-")]:
            th.join(5)
    assert len(started) == 1 and started[0][0].endswith("proj") and "Timeline" in started[0][1]
    assert said == ["Starting…", "Already started, or too old."]


def test_the_loop_outlives_an_odd_line_and_says_only_what_kind(monkeypatch, capsys):
    looks = []

    def look():
        looks.append(1)
        raise ValueError(f"odd line from {WIFI}")

    def nap(s):
        if len(looks) == 2:
            raise SystemExit
    monkeypatch.setattr(callreview, "tick", look)
    monkeypatch.setattr(callreview.time, "sleep", nap)
    with pytest.raises(SystemExit):
        callreview._loop()
    err = capsys.readouterr().err
    assert len(looks) == 2 and "ValueError" in err and not IP.search(err)


def test_the_bridge_starts_it_and_every_surface_names_it():
    """Wiring no other test runs: the entry point, and the words each surface keeps by hand."""
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    def text(*path):
        with open(os.path.join(root, *path), encoding="utf-8") as f:
            return f.read()
    assert "callreview.boot()" in text("claude_telegram_bridge.py")
    hud = ("bridge", "dashboard", "web", "src", "components", "hud")
    rows = text(*hud, "SettingsModal.tsx").split("const NOTIFY_ROWS")[1].split("const SOUND_OPTS")[0]
    groups = text("shared", "automations", "words.ts").split("NOTICE_GROUPS")[1].split("};")[0]
    for g in notices.DEFAULTS:
        assert f'["{g}",' in rows, f"Settings has no row for {g}"
        assert re.search(rf"\b{g}: ", groups), f"the phone has no word for {g}"
    bell = text(*hud, "Notifications.tsx")
    for kind in ("call_lag", "call_blind"):
        assert f'{kind}: "warn"' in bell and f'kind === "{kind}"' in bell
