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
SERVER = "192.0.2.200"        # the call server's own address, which its relay shows as yours
T0 = 1_798_700_000.0          # the call's first second
IP = re.compile(r"\d+\.\d+\.\d+\.\d+")


class Log:
    """The LiveKit service's log, answering a search the way Rivendell does."""

    def __init__(self):
        self.lines, self.now, self.asked, self.down = [], T0, [], None
        self.hours, self.where, self.on_read = 0, None, lambda: None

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

    def tls(self, at, **k):
        self.add(at, "setting ICE config", iceConfig={"preferenceSubscriber": "ICT_TLS", "preferencePublisher": "ICT_TLS"}, **k)

    def relay(self, at, was=None, **k):
        """On the backup route. `was` is the pair before it, which the log names only here when a call starts well."""
        old = {"existingPair": {"remoteProtocol": was[0], "remoteCandidateType": "srflx", "remoteAddress": was[1]}} if was else {}
        self.add(at, "ice reconnected or switched pair", transport="PUBLISHER", **old,
                 newPair={"remoteProtocol": "udp", "remoteCandidateType": "relay", "remoteAddress": SERVER}, **k)

    def active(self, at, how, **k):
        self.add(at, "participant active", connectionType=how, publisherCandidates=[f"[remote][selected:1] udp relay {SERVER}:39630"], **k)

    def to_backup(self, at, was=None, **k):
        """As on 31 December: the move, in the order the log gives it, and the relay two seconds later."""
        self.tls(at, **k)
        self.add(at, "short connection by client ice restart", reason="RR_PUBLISHER_FAILED", **k)
        self.resume(at, **k)
        self.relay(at + 2.5, was, **k)

    def resume(self, at, **k):
        self.add(at, "resuming RTC session", **k)

    def late(self, at, seconds, mime="audio/opus", rate=48000, **k):
        self.add(at, "received sender report, clock skew against media path", mime=mime, diffFirst=-int(seconds * rate), **k)

    def leave(self, at, dur, **k):
        self.add(at, "participant closing", sessionDuration=dur, reason="CLIENT_REQUEST_LEAVE", **k)

    def read(self, service_id, search, hours, instance=""):
        self.asked.append(search)
        self.hours, self.where = hours, (service_id, instance)
        self.on_read()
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
    monkeypatch.setattr(telegram, "send", lambda chat, text, kb=None, **k: sent.append((text, kb)) or log.how.append(k) or {"message_id": 1})
    monkeypatch.setattr(callreview, "firefox_fix", lambda start: "unsure")
    log.sent, log.how = sent, []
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
    assert "Numbers: 1 reconnect · sound up to 17 s late · fell back to TCP 1 time\n" in text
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


def test_a_message_telegram_refused_goes_out_once_it_can(world, monkeypatch):
    ok = telegram.send
    arm(world)
    cut(world)
    monkeypatch.setattr(telegram, "send", lambda *a, **k: None)
    for i in range(200):                                    # most of a day, many tries
        tick(world, T0 + 3000 + i * 300)
    monkeypatch.setattr(telegram, "send", ok)
    tick(world, T0 + 3000 + 200 * 300)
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
    assert "can't read" in only(world)[0] and "Settings, Integrations" in world.sent[0][0]    # the page's name in the menu
    world.down = None
    tick(world, T0 + 110000)
    assert len(world.sent) == 1


def test_a_day_of_looks_that_break_on_an_odd_line_is_said_too(world, capsys):
    arm(world)
    world.add(T0, "participant closing", sessionDuration=f"from {WIFI}")
    for i in range(300):
        tick(world, T0 + i * 300)
    assert "can't read" in only(world)[0]
    err = capsys.readouterr().err
    assert err.count("ValueError") == 1 and not IP.search(err)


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


# --- each limit, just past it -------------------------------------------------------

def known(log):
    """A short cut call and its review: from here on the VPN's address and the way around it are known."""
    arm(log)
    cut(log, leave=120)
    tick(log, T0 + 500)
    log.sent.clear()


def later(log, t, *events, pid="PA_2", leave=600, look=1000, room="den", **k):
    """One more call at `t`; `events` are (seconds in, method, args…). Its review, or None."""
    log.join(t, pid=pid, room=room, **k)
    for after, what, *args in events:
        getattr(log, what)(t + after, *args, pid=pid, room=room)
    log.leave(t + leave, leave - 1, pid=pid, room=room)
    before = len(log.sent)
    tick(log, t + leave + look)
    return log.sent[-1][0] if len(log.sent) > before else None


FAR = T0 + 9000


FELL = ((1, "pair", "udp", WIFI), (11, "fall_back"), (12, "pair", "tcp", VPN))
CUT = "the direct Wi-Fi path was cut, so the call fell back to TCP inside the VPN."


@pytest.mark.parametrize("fix,events,route,numbers,cause,advice", [
    ("missing", FELL, "UDP, direct, then TCP, through the VPN", "0 reconnects · fell back to TCP 1 time", CUT,
     "The Firefox setting that prevents this is gone. In the Firefox Workspaces profile's user.js, put it back: "
     "media.peerconnection.ice.default_address_only = true. Then restart Firefox."),
    ("stale", FELL, "UDP, direct, then TCP, through the VPN", "0 reconnects · fell back to TCP 1 time", CUT,
     "The Firefox fix is in place, but Firefox hasn't restarted since. Restart Firefox."),
    ("unsure", FELL, "UDP, direct, then TCP, through the VPN", "0 reconnects · fell back to TCP 1 time", CUT,
     "The Firefox fix is in place, and Firefox was closed or restarted since this call began. Your next call should hold; if it doesn't, the fix isn't enough."),
    ("failed", FELL, "UDP, direct, then TCP, through the VPN", "0 reconnects · fell back to TCP 1 time", CUT,
     "The Firefox fix was on during this call and didn't help. Tap Investigate to have an agent look into it."),
    ("", ((1, "pair", "udp", VPN), (11, "late", 5)), "UDP, through the VPN", "0 reconnects · sound up to 5 s late",
     "the VPN was slow: the call kept its good route, but the sound came late.", "Try another VPN server before your next call."),
    ("", ((11, "resume"), (12, "resume")), "the server didn't log it", "2 reconnects", "No known cause matches.",
     "Nothing I know of yet. Tap Investigate to have an agent look into it."),
    ("", ((1, "pair", "udp", VPN), (2, "late", 1.9), (11, "resume"), (12, "resume")), "UDP, through the VPN", "2 reconnects", "No known cause matches.",
     "Nothing I know of yet. Tap Investigate to have an agent look into it.")])
def test_the_whole_message(world, monkeypatch, fix, events, route, numbers, cause, advice):
    known(world)
    monkeypatch.setattr(callreview, "firefox_fix", lambda start: fix)
    day = datetime.fromtimestamp(FAR)
    begin, end = (datetime.fromtimestamp(FAR + s).strftime("%H:%M") for s in (0, 600))
    assert later(world, FAR, *events) == (
        f"📞 Your Osanwe call lagged\nden · {day:%a} {day.day} {day:%b}, {begin} to {end} (10 min) · Firefox on Mac\n\n"
        f"When: from {begin}, 11 s in, {'until the end' if route.endswith('TCP, through the VPN') else 'last at ' + begin}\n"
        f"Route: {route}\nNumbers: {numbers}\n\nLikely cause: {cause}\n\nWhat to do: {advice}")


def test_the_words_for_the_server_the_left_over_route_and_other_apps(world):
    known(world)
    world.resume(FAR + 11, who=HER, pid="PA_9")
    assert later(world, FAR, *FELL).endswith(
        "Likely cause: trouble on the server's side: someone else in the room dropped in the same minute.\n\n"
        "What to do: Nothing on your side. If it repeats, look at the call server.")
    assert later(world, FAR + 1200, (0, "fall_back"), (1, "pair", "tcp", VPN), pid="PA_3").endswith(
        "Likely cause: the slow route was left over from your call before this one.\n\n"
        "What to do: Stay out for a few minutes before you join again, so the server forgets it.")
    for i, device in enumerate([("Chrome", "Mac OS X"), ("Firefox", "Windows")]):
        t = FAR + 20000 * (i + 1)
        world.join(t, *device, pid=f"PA_{4 + i}")
        world.pair(t + 1, "udp", WIFI, pid=f"PA_{4 + i}")
        world.fall_back(t + 11, pid=f"PA_{4 + i}")
        world.pair(t + 12, "tcp", VPN, pid=f"PA_{4 + i}")
        world.leave(t + 80, 67, pid=f"PA_{4 + i}")
        tick(world, t + 1000)
        assert "(80 s)" in world.sent[-1][0] and world.sent[-1][0].endswith(
            f"Likely cause: {CUT}\n\nWhat to do: If this was your Mac, join from Firefox: a setting there prevents this. Other apps have none.")


def test_the_timeline_says_each_thing_that_happened(world):
    arm(world)
    text = later(world, T0, (1, "pair", "udp", CAFE), (11, "fall_back"), (12, "resume"), leave=100)
    assert "(2 min)" in text
    prompt = callreview.take(world.sent[0][1]["inline_keyboard"][0][0]["callback_data"][3:])["prompt"]
    lines = prompt.split("call server's log:\n")[1].split("\n\n")[0].split("\n")
    assert [ln[9:] for ln in lines] == ["joined", "on UDP, route not known", "its connection was cut right after it opened",
                                        "the server moved it to TCP", "reconnected", "left"]


def test_a_long_route_is_cut_short(world):
    known(world)
    text = later(world, FAR, *[(i, "pair", ("udp", "tcp")[i % 2], VPN) for i in range(5)], (20, "resume"), (21, "resume"))
    assert "Route: UDP, through the VPN, then TCP, through the VPN, then UDP, through the VPN, and 2 more switches\n" in text


def test_the_first_look_learns_the_addresses_from_your_past_week(world):
    cut(world, t=T0 - 5 * 86400, leave=600, pid="PA_0")
    world.join(T0 - 4 * 86400, pid="PA_9", who=HER)         # hers teach nothing
    world.pair(T0 - 4 * 86400 + 1, "udp", CAFE, pid="PA_9", who=HER)
    world.fall_back(T0 - 4 * 86400 + 11, pid="PA_9", who=HER)
    world.pair(T0 - 4 * 86400 + 12, "tcp", "192.0.2.45", pid="PA_9", who=HER)
    arm(world)
    assert "Route: UDP, through the VPN\n" in later(world, T0, (1, "pair", "udp", VPN), (20, "late", 5))
    assert "Route: UDP. I can't tell" in later(world, T0 + 9000, (1, "pair", "udp", CAFE), (20, "late", 5), pid="PA_3")


def test_the_leaving_names_the_device_when_the_joining_does_not(world):
    arm(world)
    world.add(T0, "starting RTC session")
    world.resume(T0 + 60)
    world.resume(T0 + 90)
    world.leave(T0 + 600, 590, clientInfo={"browser": "Safari", "os": "iOS"})
    tick(world, T0 + 1000)
    assert only(world)[0].split("\n")[1].endswith("(10 min) · Safari on iOS")


def test_lines_with_their_details_missing_break_nothing(world, capsys):
    arm(world)
    for i, msg in enumerate(callreview._KINDS):
        world.add(T0 + i, msg)
        world.add(T0 + i, msg, pid=None)
        world.lines[-2]["payload"].pop("room")
    world.add(T0 + 60, "setting ICE config", iceConfig={"preferenceSubscriber": "ICT_TCP"}, room=None)
    world.add(T0 + 600, "participant closing", room=None)
    tick(world, T0 + 1000)
    text, kb = only(world)
    assert text.split("\n")[1].endswith("(10 min)") and capsys.readouterr().err == ""


def test_looks_two_hours_apart_say_a_day_without_the_log_too(world):
    arm(world)
    world.down = "unreachable"
    for i in range(12):
        tick(world, T0 + i * 7200)
    assert world.sent == []
    tick(world, T0 + 24 * 3600)
    assert only(world)[0] == ("📞 Call reviews are off. For a day I can't read the call server's log, so a laggy call goes unnoticed. "
                              "Check the Rivendell link in Settings, Integrations.")
    row, = notices.feed()
    assert (row["subject"], row["title"]) == ("call-review", "Call reviews")


@pytest.mark.parametrize("cfg", [{"service_id": "svc"}, {"identity": ME}, {}])
def test_half_its_settings_are_none(tmp_path, monkeypatch, cfg):
    monkeypatch.setattr(config, "BRIDGE_DB", str(tmp_path / "bridge.db"))
    (tmp_path / "call_review.json").write_text(json.dumps(cfg))
    assert not callreview.on()


def test_just_past_a_limit_is_laggy(world):
    arm(world)
    assert "2 s late" in later(world, T0, (30, "late", 2.1), leave=61)


def test_a_fallback_over_an_hour_ago_left_nothing_behind(world):
    known(world)
    assert "No known cause" in later(world, T0 + 120 + 4000, (0, "fall_back"), (1, "pair", "tcp", VPN))


def test_a_call_that_began_on_udp_is_not_on_a_left_over_route(world):
    known(world)
    assert "left over" not in later(world, T0 + 1200, (1, "pair", "udp", VPN), (60, "resume"), (90, "resume"))


@pytest.mark.parametrize("room,after,blamed", [("den", 50, True), ("den", 100, False), ("attic", 50, False)])
def test_only_the_same_room_in_the_same_minute_is_the_servers_fault(world, room, after, blamed):
    arm(world)
    cut(world)
    world.add(T0 + 11 + after, "setting ICE config", who=HER, pid="PA_9", room=room, iceConfig={"preferenceSubscriber": "ICT_TCP"})
    tick(world, T0 + 3000)
    assert ("server's side" in only(world)[0]) == blamed


def drops_with_her(log, t):
    log.resume(t + 5, who=HER, pid="PA_9")


def test_the_server_is_blamed_for_the_drop_you_share_not_only_the_first_bad_sign(world):
    known(world)
    drops_with_her(world, FAR + 1800)
    text = later(world, FAR, (1, "pair", "udp", VPN), (300, "late", 2.2), (1800, "resume"), (1810, "resume"), leave=3000)
    assert "server's side" in text                          # not the slow VPN
    drops_with_her(world, FAR + 10800)
    text = later(world, FAR + 9000, (1, "pair", "udp", WIFI), (300, "late", 2.2), (1800, "fall_back"), (1801, "pair", "tcp", VPN),
                 leave=3000, pid="PA_3")
    assert "server's side" in text                          # not the Wi-Fi
    drops_with_her(world, FAR + 19800)
    text = later(world, FAR + 18000, (1, "pair", "udp", CAFE), (300, "late", 2.2), (1800, "fall_back"), leave=3000, pid="PA_4")
    assert "server's side" in text                          # nor "no known cause"


def test_a_later_drop_she_shares_does_not_clear_the_wifi_that_was_cut_first(world):
    known(world)
    drops_with_her(world, FAR + 1800)
    text = later(world, FAR, (1, "pair", "udp", WIFI), (11, "fall_back"), (12, "pair", "tcp", VPN), (1800, "resume"), leave=3000)
    assert "direct Wi-Fi path was cut" in text


def test_a_call_moved_to_tcp_did_not_keep_its_good_route(world):
    known(world)
    assert "No known cause" in later(world, FAR, (1, "pair", "udp", VPN), (11, "fall_back"), (60, "late", 5))


def test_one_reconnect_is_not_when_it_began(world):
    arm(world)
    assert "15 min in" in later(world, T0, (60, "resume"), (900, "late", 5), leave=1200)


def test_a_fallback_without_a_cut_is_not_the_wifi_bug(world):
    known(world)
    world.add(FAR + 11, "setting ICE config", pid="PA_2", iceConfig={"preferenceSubscriber": "ICT_TCP"})
    assert "No known cause" in later(world, FAR, (1, "pair", "udp", WIFI), (12, "pair", "tcp", VPN))


def test_late_sound_outside_the_vpn_is_not_blamed_on_it(world):
    known(world)
    assert "No known cause" in later(world, FAR, (1, "pair", "udp", WIFI), (60, "late", 5))


def test_another_browser_is_told_to_join_from_firefox_and_teaches_no_address(world):
    arm(world)
    cut(world, browser="Chrome")
    tick(world, T0 + 3000)
    assert "can't tell" in only(world)[0]
    cut(world, t=FAR, leave=120, pid="PA_2")                # Firefox teaches them
    tick(world, FAR + 500)
    assert "join from Firefox" in later(world, FAR + 5000, (1, "pair", "udp", WIFI), (11, "fall_back"),
                                        (12, "pair", "tcp", VPN), pid="PA_3", browser="Chrome")


def test_only_a_cut_teaches_an_address_and_the_first_lesson_stays(world):
    known(world)
    text = later(world, FAR, (1, "pair", "udp", CAFE), (11, "fall_back"), (12, "pair", "tcp", CAFE))    # the same way, over TCP
    assert "UDP, then TCP. I can't tell" in text
    text = later(world, FAR + 9000, (1, "pair", "udp", WIFI), (11, "fall_back"), (12, "pair", "tcp", WIFI), (13, "pair", "udp", CAFE),
                 (14, "pair", "tcp", "192.0.2.45"), pid="PA_3")                                          # back on UDP: no longer cut
    assert "UDP, direct, then TCP, direct, then UDP, and 1 more switch. I can't tell" in text
    text = later(world, FAR + 18000, (1, "pair", "udp", VPN), (11, "fall_back"), (12, "pair", "tcp", WIFI), pid="PA_4")
    assert "UDP, through the VPN, then TCP, direct" in text


def test_the_head_the_route_and_when_it_ended(world):
    known(world)
    text = later(world, FAR, (1, "pair", "udp", VPN), (2, "pair", "udp", VPN), (30, "resume"), (60, "resume"), leave=600)
    assert text.split("\n")[1].endswith("(10 min) · Firefox on Mac")
    assert "Route: UDP, through the VPN\n" in text
    assert f"last at {datetime.fromtimestamp(FAR + 60).strftime('%H:%M')}" in text
    assert "until the end" in later(world, FAR + 9000, (30, "resume"), (1100, "resume"), leave=1200, pid="PA_3")
    assert "until the end" in later(world, FAR + 18000, (30, "fall_back"), (31, "pair", "tcp", VPN), leave=1200, pid="PA_4")


def test_the_timeline_keeps_to_what_got_worse_and_to_120_lines(world):
    arm(world)
    later(world, T0, (1, "pair", "udp", CAFE), *[(10 + i, "late", 3 + i / 100) for i in range(50)], (70, "late", 9),
          *[(100 + i, "resume") for i in range(130)])
    prompt = callreview.take(world.sent[0][1]["inline_keyboard"][0][0]["callback_data"][3:])["prompt"]
    assert re.findall(r"sound (\S+) s late", prompt) == ["3.0", "9.0"]
    assert "on UDP, route not known" in prompt
    at = datetime.fromtimestamp(T0)
    assert prompt.startswith("Find out why this Osanwe call of mine lagged. The fixed rules in bridge/callreview.py found no fix for it.\n\n📞")
    assert f"\n\nTimeline, from the call server's log:\n{at:%H:%M:%S} joined\n" in prompt
    assert "docs/superpowers/specs/call-review.md" in prompt and "get_service_logs" in prompt
    assert prompt.endswith("Change nothing, and never write an IP address in your answer.")
    assert prompt.count("reconnected") == 116 and "… 15 more" in prompt     # joined, on UDP, late twice, 130 of these, left


def test_with_no_known_cause_the_device_named_is_the_one_that_dropped(world):
    known(world)
    world.join(FAR, "Safari", "iOS", pid="PA_2")
    world.leave(FAR + 600, 599, pid="PA_2")
    text = later(world, FAR + 700, (60, "resume"), (90, "resume"), pid="PA_3")
    assert text.split("\n")[1].endswith("(22 min) · Firefox on Mac")


def test_a_left_over_route_that_later_moves_to_wifi_was_not_cut(world):
    known(world)
    text = later(world, T0 + 1200, (0, "fall_back"), (1, "pair", "tcp", VPN), (300, "pair", "udp", WIFI))
    assert "Route: TCP, through the VPN, then UDP, direct\n" in text and "left over" in text


def test_a_drop_from_the_vpn_is_not_a_wifi_cut_because_wifi_came_before(world):
    known(world)
    text = later(world, FAR, (1, "pair", "udp", WIFI), (60, "pair", "udp", VPN), (300, "fall_back"), (301, "pair", "tcp", VPN))
    assert "No known cause" in text


@pytest.mark.parametrize("after,blamed", [(0, False), (10, True)])
def test_someone_joining_on_the_slow_route_did_not_drop(world, after, blamed):
    """In the real log a left-over route shows as you join; a cut never within ten seconds of it."""
    known(world)
    world.join(FAR + 30, who=HER, pid="PA_9")
    world.fall_back(FAR + 30 + after, who=HER, pid="PA_9")
    assert ("server's side" in later(world, FAR, *FELL)) == blamed


@pytest.mark.parametrize("back,device,cut_named", [
    (1, ("Firefox", "Mac OS X"), True), (90, ("Firefox", "Mac OS X"), False), (1, ("Safari", "iOS"), False)])
def test_a_cut_that_made_the_browser_rejoin_is_still_a_cut(world, back, device, cut_named):
    """As on 27 December: on the slow route, then on Wi-Fi, cut there, and back a second later as a new stay."""
    known(world)
    world.join(FAR, pid="PA_2")
    world.pair(FAR + 1, "tcp", VPN, pid="PA_2")
    world.pair(FAR + 1600, "udp", WIFI, pid="PA_2")
    world.fall_back(FAR + 1617, pid="PA_2")
    world.leave(FAR + 1618, 1600, pid="PA_2")
    world.join(FAR + 1617 + back, *device, pid="PA_3")
    world.fall_back(FAR + 1617 + back, pid="PA_3")
    world.pair(FAR + 1618 + back, "tcp", VPN, pid="PA_3")
    world.leave(FAR + 2400, 700, pid="PA_3")
    tick(world, FAR + 3000)
    assert ("direct Wi-Fi path was cut" in only(world)[0]) == cut_named


def test_a_switch_to_tcp_the_server_did_not_order_is_not_called_a_cut(world):
    known(world)
    assert "No known cause" in later(world, FAR, (1, "pair", "udp", WIFI), (11, "add", "short ice connection"), (12, "pair", "tcp", VPN),
                                     (12, "resume"), (20, "resume"))


def test_a_wifi_stay_and_a_vpn_stay_do_not_add_up_to_a_cut(world):
    known(world)
    world.join(FAR, pid="PA_2")
    world.pair(FAR + 1, "udp", WIFI, pid="PA_2")
    world.leave(FAR + 600, 599, pid="PA_2")
    assert "No known cause" in later(world, FAR + 700, (1, "fall_back"), (2, "pair", "tcp", VPN), pid="PA_3")


def test_a_late_closing_of_an_old_stay_does_not_shorten_the_call(world):
    arm(world)
    cut(world, leave=1200)
    world.join(T0 + 550, pid="PA_2")
    world.leave(T0 + 580, 29, pid="PA_2")
    tick(world, T0 + 1600)
    assert "(20 min)" in only(world)[0]


# --- the backup route (TURN over TLS) ---------------------------------------------------

USUAL_CUT = "Likely cause: the call's usual route was cut, so it moved to the backup route, which is slower."
BACKUP_DO = ("What to do: Before your next call, turn the VPN on or off, or use another network. Then stay out for a few minutes "
             "before you join again, so the server forgets the backup route.")


def on_backup(log, t, *events, pid="PA_2", leave=600):
    """A call that starts on the backup route. The log lists the server's choice before the joining, and no pair at all."""
    log.tls(t, pid=pid)
    log.join(t, pid=pid)
    log.active(t + 0.8, "turn", pid=pid)
    before = len(log.sent)
    for after, what, *args in events:
        getattr(log, what)(t + after, *args, pid=pid)
    log.leave(t + leave, leave - 1, pid=pid)
    tick(log, t + leave + 1000)
    return log.sent[-1][0] if len(log.sent) > before else None


def test_one_cut_the_backup_route_saved_sends_a_short_review(world):
    """The real call of 31 December: cut 52 s in, on the relay, then back as a new stay that starts on it."""
    known(world)
    world.join(FAR, pid="PA_2")
    world.active(FAR + 1, "udp", pid="PA_2")
    world.to_backup(FAR + 52, ("udp", WIFI), pid="PA_2")
    world.leave(FAR + 69, 68, pid="PA_2")
    assert on_backup(world, FAR + 70, pid="PA_3", leave=570) == only(world)[0]
    day = datetime.fromtimestamp(FAR)
    begin, cut_at, end = (datetime.fromtimestamp(FAR + s).strftime("%H:%M") for s in (0, 52, 640))
    said = f"The usual route was cut at {cut_at}, 52 s in, and the backup route saved the call. It may have frozen for up to a minute."
    text, kb = only(world)
    assert text == f"📞 Your Osanwe call was cut once\nden · {day:%a} {day.day} {day:%b}, {begin} to {end} (11 min) · Firefox on Mac\n\n{said}"
    assert kb is None and notices.feed()[0]["body"] == said


def test_a_good_call_that_starts_on_the_backup_route_says_nothing(world):
    known(world)
    assert on_backup(world, FAR, (60, "resume"), (90, "late", 1.9)) is None


def test_lag_after_moving_to_the_backup_route(world):
    known(world)
    text = later(world, FAR, (1, "active", "udp"), (52, "to_backup", ("udp", WIFI)), (200, "late", 5))
    assert "📞 Your Osanwe call lagged\n" in text and "52 s in" in text
    assert "Route: UDP, direct, then the backup route\n" in text
    assert "Numbers: 1 reconnect · sound up to 5 s late · sent to the backup route 1 time\n" in text
    assert text.endswith(f"{USUAL_CUT}\n\n{BACKUP_DO}")
    assert world.sent[-1][1] is None


def test_lag_on_a_call_that_starts_on_the_backup_route(world):
    known(world)
    text = on_backup(world, FAR, (200, "late", 5))
    assert "Route: the backup route\n" in text and "Numbers: 0 reconnects · sound up to 5 s late\n" in text
    assert text.endswith("Likely cause: the call started on the backup route, which is slower, because its usual route had been cut or blocked."
                         f"\n\n{BACKUP_DO}")


def test_two_moves_to_the_backup_route_get_the_full_review(world):
    known(world)
    text = later(world, FAR, (1, "pair", "udp", VPN), (52, "to_backup"), (300, "pair", "udp", VPN), (400, "to_backup"))
    assert "sent to the backup route 2 times" in text and USUAL_CUT in text
    assert "Route: UDP, through the VPN, then the backup route, then UDP, through the VPN, and 1 more switch\n" in text


def test_a_cut_the_backup_route_did_not_save_is_not_called_saved(world):
    known(world)
    text = later(world, FAR, (1, "pair", "udp", VPN), (52, "tls"), (52, "resume"), leave=80)
    assert "saved" not in text and "Likely cause: the call's usual route was cut, and the log doesn't show the backup route taking over." in text


def test_a_cut_right_after_a_start_with_no_pair_still_names_the_route(world):
    known(world)
    text = later(world, FAR, (1, "active", "udp"), (52, "tls"), (52, "resume"), leave=80)
    assert "Route: UDP. I can't tell" in text and "the log doesn't show the backup route taking over" in text


@pytest.mark.parametrize("back,device,saved", [
    (20, ("Firefox", "Mac OS X"), True), (240, ("Firefox", "Mac OS X"), False), (20, ("Safari", "iOS"), False)])
def test_only_a_quick_rejoin_on_the_same_device_was_saved(world, back, device, saved):
    known(world)
    world.join(FAR, pid="PA_2")
    world.pair(FAR + 1, "udp", VPN, pid="PA_2")
    world.tls(FAR + 600, pid="PA_2")
    world.resume(FAR + 600, pid="PA_2")
    world.leave(FAR + 610, 609, pid="PA_2")
    t = FAR + 610 + back
    world.join(t, *device, pid="PA_3")
    world.tls(t, pid="PA_3")
    world.active(t + 1, "turn", pid="PA_3")
    world.leave(t + 600, 599, pid="PA_3")
    tick(world, t + 1000)
    text = only(world)[0]
    assert ("saved" in text) == saved and ("the call's usual route was cut and the call was lost. You came back on the backup route, which is slower." in text) != saved


def test_a_move_that_took_longer_than_a_minute_is_not_said_to_take_one(world):
    known(world)
    text = later(world, FAR, (1, "pair", "udp", VPN), (52, "tls"), (150, "relay"))
    assert "up to a minute" not in text and USUAL_CUT in text


def test_a_move_the_browser_made_by_itself_is_a_move_too(world):
    known(world)
    assert "the backup route saved the call" in later(world, FAR, (1, "pair", "udp", VPN), (52, "relay"))


def test_a_relay_tried_while_joining_or_a_slow_joining_is_no_cut(world):
    known(world)
    assert later(world, FAR, (1, "relay"), (2, "pair", "udp", VPN)) is None
    assert later(world, FAR + 9000, (9, "active", "turn"), (10, "relay"), pid="PA_3") is None


def test_a_left_over_choice_that_came_up_on_udp_is_not_on_the_backup_route(world):
    """The server still says relay as you join, but UDP works again: another network, or the VPN switched."""
    known(world)
    text = later(world, FAR, (0, "tls"), (1, "active", "udp"), (500, "to_backup", ("udp", VPN)))
    assert "was cut once" in text
    text = later(world, FAR + 9000, (0, "tls"), (1, "active", "udp"), (500, "late", 5), pid="PA_3")
    assert "No known cause" in text and "Route: UDP. I can't tell" in text


def test_the_same_choice_again_on_the_backup_route_is_no_second_cut(world):
    known(world)
    assert "was cut once" in later(world, FAR, (1, "pair", "udp", VPN), (52, "to_backup"), (300, "tls"))


def test_lag_away_from_the_backup_route_is_not_blamed_on_it(world):
    known(world)
    assert "No known cause" in later(world, FAR, (1, "pair", "udp", VPN), (52, "late", 5), (400, "to_backup"))
    assert "No known cause" in on_backup(world, FAR + 9000, (100, "pair", "udp", CAFE), (300, "resume"), (330, "resume"), pid="PA_3")
    # The sound goes late as the cut begins, before the browser gives up on the old route.
    assert USUAL_CUT in later(world, FAR + 18000, (1, "pair", "udp", VPN), (380, "late", 5), (400, "to_backup"), pid="PA_4")


def test_joining_on_the_backup_route_is_not_your_drop(world):
    known(world)
    world.resume(FAR + 30, who=HER, pid="PA_9")
    assert "the call started on the backup route" in on_backup(world, FAR, (2000, "late", 5), leave=2600)
    t = FAR + 9000                                          # cut and saved, and much later back on the relay
    world.join(t, pid="PA_3")
    world.pair(t + 1, "udp", VPN, pid="PA_3")
    world.to_backup(t + 52, pid="PA_3")
    world.leave(t + 600, 599, pid="PA_3")
    world.resume(t + 680, who=HER, pid="PA_9")
    assert "was cut once" in on_backup(world, t + 640, pid="PA_4")


def test_a_network_that_never_let_udp_through_cut_nothing(world):
    """The first try fails, the server picks the relay, and only then is the call up."""
    known(world)
    assert later(world, FAR, (12, "tls"), (12, "resume"), (14, "active", "turn"), leave=900) is None
    assert later(world, FAR + 9000, (10, "fall_back"), (10, "resume"), (20, "tls"), (20, "resume"), (22, "active", "turn"), leave=900, pid="PA_3") is None
    assert later(world, FAR + 13000, (12, "tls"), (12, "resume"), (13.8, "relay"), (14, "active", "turn"), leave=900, pid="PA_5") is None
    # Nor is it a drop when someone else joins that way as your call is cut.
    t = FAR + 18000
    world.join(t + 20, who=HER, pid="PA_9")
    world.tls(t + 32, who=HER, pid="PA_9")
    world.resume(t + 32, who=HER, pid="PA_9")
    world.active(t + 34, "turn", who=HER, pid="PA_9")
    assert "was cut once" in later(world, t, (1, "pair", "udp", VPN), (52, "to_backup"), pid="PA_4")


@pytest.mark.parametrize("tried", ["tls", "fall_back"])
def test_a_first_try_that_never_came_up_was_not_cut(world, tried):
    """No UDP here: the first stay fails, and the browser comes back as a new one that starts on the relay."""
    known(world)
    world.join(FAR, pid="PA_2")
    getattr(world, tried)(FAR + 12, pid="PA_2")
    world.resume(FAR + 12, pid="PA_2")
    world.leave(FAR + 18, 0, pid="PA_2")
    assert on_backup(world, FAR + 20, pid="PA_3") is None


@pytest.mark.parametrize("up,blamed", [(True, True), (False, False)])
def test_someone_elses_try_that_never_came_up_is_no_drop(world, up, blamed):
    known(world)
    world.join(FAR + 20, who=HER, pid="PA_9")
    if up:
        world.active(FAR + 21, "udp", who=HER, pid="PA_9")
    world.tls(FAR + 32, who=HER, pid="PA_9")
    world.leave(FAR + 40, 0, who=HER, pid="PA_9")
    text = later(world, FAR, (1, "pair", "udp", VPN), (52, "to_backup"))
    assert ("server's side" in text) == blamed and ("was cut once" in text) != blamed


def test_a_call_already_up_that_comes_up_again_on_the_backup_route_was_cut(world):
    known(world)
    assert "was cut once" in later(world, FAR, (1, "active", "udp"), (52, "to_backup"), (55, "active", "turn"))
    assert on_backup(world, FAR + 9000, (30, "resume"), (60, "resume"), (61, "active", "turn"), pid="PA_3")


def test_the_route_before_a_rejoin_on_the_backup_route_is_named(world):
    """A stay that starts on UDP can log no pair at all, and nor does one that starts on the relay."""
    known(world)
    for i, (first, second, said) in enumerate([
            ([("late", 600, 5)], [], "No known cause"),
            ([], [(200, "late", 5)], "the call came back on the backup route"),
            ([("tls", 899), ("resume", 899)], [(200, "late", 5)], USUAL_CUT)]):
        t, pid = FAR + 9000 * i, f"PA_{i}a"
        world.join(t, pid=pid)
        world.active(t + 1, "udp", pid=pid)
        for what, after, *args in first:
            getattr(world, what)(t + after, *args, pid=pid)
        world.leave(t + 900, 899, pid=pid)
        text = on_backup(world, t + 930, *second, pid=f"PA_{i}b")
        assert "Route: UDP, then the backup route. I can't tell" in text and said in text


def test_a_route_named_by_its_pair_is_not_named_twice(world):
    known(world)
    text = later(world, FAR, (0.5, "active", "udp"), (1, "pair", "udp", VPN), (52, "to_backup", ("udp", VPN)), (200, "late", 5))
    assert "Route: UDP, through the VPN, then the backup route\n" in text
    text = later(world, FAR + 9000, (0.5, "active", "udp"), (300, "pair", "tcp", VPN), (400, "resume"), (410, "resume"), pid="PA_3")
    assert "Route: TCP, through the VPN\n" in text         # without the backup route, as it always was


def test_trouble_that_would_be_laggy_without_the_backup_route_is_not_blamed_on_it(world):
    known(world)
    text = on_backup(world, FAR, (60, "resume"), (100, "pair", "udp", VPN), (1500, "fall_back"), leave=2000)
    assert "No known cause" in text
    text = on_backup(world, FAR + 9000, (60, "resume"), (100, "pair", "udp", VPN), (1500, "resume"), (1510, "resume"), leave=2000, pid="PA_3")
    assert "No known cause" in text
    text = later(world, FAR + 18000, (1, "pair", "udp", VPN), (300, "resume"), (330, "resume"), (3000, "to_backup"), leave=3600, pid="PA_4")
    assert "No known cause" in text
    text = later(world, FAR + 27000, (1, "pair", "udp", VPN), (300, "resume"), (3000, "to_backup"), leave=3600, pid="PA_5")
    assert USUAL_CUT in text                                # one reconnect is a hiccup


def test_a_call_cut_on_tcp_is_not_said_to_be_on_udp(world):
    known(world)
    text = later(world, FAR, (1, "active", "tcp"), (300, "to_backup", ("tcp", VPN)))
    assert "was cut once" in text and "UDP" not in text


@pytest.mark.parametrize("device,blamed", [(("Firefox", "Mac OS X"), True), (("Safari", "iOS"), False)])
def test_a_rejoin_that_lands_on_the_backup_route(world, device, blamed):
    """The old route goes bad, you rejoin, and the server puts you on the relay without having said so before."""
    known(world)
    world.join(FAR, *device, pid="PA_2")
    world.pair(FAR + 1, "udp", VPN, pid="PA_2")
    world.late(FAR + 280, 5, pid="PA_2")
    world.leave(FAR + 290, 289, pid="PA_2")
    text = on_backup(world, FAR + 300, pid="PA_3")
    assert ("the call came back on the backup route, which is slower, because its usual route had been cut or blocked." in text) == blamed
    assert ("No known cause" in text) != blamed             # another device's trouble is its own


def test_the_vpn_is_not_blamed_when_its_route_was_cut(world):
    known(world)
    assert "VPN was slow" not in later(world, FAR, (1, "pair", "udp", VPN), (52, "tls"), (60, "late", 5))


@pytest.mark.parametrize("after,blamed", [(0, False), (10, True)])
def test_someone_else_moving_to_the_backup_route_dropped_too_unless_they_joined_on_it(world, after, blamed):
    known(world)
    world.tls(FAR + 30 + after, who=HER, pid="PA_9")
    world.join(FAR + 30, who=HER, pid="PA_9")
    world.active(FAR + 31, "udp" if after else "turn", who=HER, pid="PA_9")
    text = later(world, FAR, (1, "pair", "udp", WIFI), (52, "to_backup"))
    assert ("server's side" in text) == blamed and ("was cut once" in text) != blamed


def test_the_relay_teaches_no_address(world, tmp_path):
    """It shows the call server's own address, so neither it nor what follows it says VPN or direct."""
    arm(world)
    later(world, T0, (1, "relay"), (11, "fall_back"), (12, "pair", "tcp", CAFE), pid="PA_5")
    later(world, FAR, (1, "pair", "udp", WIFI), (11, "fall_back"), (12, "relay"), (100, "pair", "tcp", CAFE), pid="PA_6")
    assert json.loads((tmp_path / "call_review_state.json").read_text())["known"] == {}


def test_the_relay_between_a_cut_and_the_vpn_is_not_the_wifi_bug(world):
    known(world)
    assert CUT not in later(world, FAR, (1, "pair", "udp", WIFI), (11, "fall_back"), (12, "relay"), (100, "pair", "tcp", VPN))


def test_the_backup_route_in_the_timeline_and_no_address_anywhere(world, tmp_path, capsys):
    known(world)
    later(world, FAR, (1, "active", "udp"), (60, "late", 5), (400, "to_backup", ("udp", WIFI)))
    prompt = callreview.take(world.sent[-1][1]["inline_keyboard"][0][0]["callback_data"][3:])["prompt"]
    assert "the server chose the backup route\n" in prompt and "on the backup route\n" in prompt
    later(world, FAR + 9000, (52, "to_backup", ("udp", CAFE)), pid="PA_3")
    on_backup(world, FAR + 18000, (200, "late", 5), pid="PA_4")
    assert len(world.sent) == 3
    out = capsys.readouterr()
    assert not IP.search(json.dumps([world.sent, notices.feed()]) + prompt + out.out + out.err)
    assert SERVER not in (tmp_path / "call_review_state.json").read_text()


# --- looking and telling ------------------------------------------------------------

def test_it_reads_a_week_first_then_a_day_back_even_past_a_stay_that_never_closed(world, tmp_path):
    (tmp_path / "call_review.json").write_text(json.dumps({"service_id": "svc", "identity": ME, "instance": "two"}))
    arm(world)
    assert (world.hours, world.where) == (168, ("svc", "two"))
    world.join(T0)                                          # its leaving is never logged
    for i in range(80):
        tick(world, T0 + i * 3600)
    assert world.hours <= 26
    tick(world, T0 + 30 * 86400)
    assert world.hours == 168


def test_a_call_of_days_with_short_breaks_is_one_call(world):
    arm(world)
    for i in range(4):
        world.join(T0 + i * 72000, pid=f"PA_{i}")
        world.resume(T0 + i * 72000 + 60, pid=f"PA_{i}")
        world.leave(T0 + (i + 1) * 72000 - 60, 71900, pid=f"PA_{i}")
    for i in range(82):
        tick(world, T0 + i * 3600)
    assert "4 reconnects" in only(world)[0]


def test_a_button_tapped_during_a_look_stays_used(world):
    arm(world)
    phone_call(world)
    tick(world, T0 + 1000)
    token = only(world)[1]["inline_keyboard"][0][0]["callback_data"][3:]
    world.on_read = lambda: callreview.take(token)
    tick(world, T0 + 1300)
    assert callreview.take(token) is None


def test_the_twenty_newest_buttons_work(world):
    arm(world)
    for i in range(21):
        later(world, T0 + i * 3000, (60, "resume"), (90, "resume"), pid=f"PA_{i}")
    cases = [callreview.take(kb["inline_keyboard"][0][0]["callback_data"][3:]) for _, kb in world.sent]
    assert cases[0] is None and len([c for c in cases if c]) == 20


@pytest.mark.parametrize("named", [True, False])
def test_no_button_without_a_project_folder(world, tmp_path, named):
    if named:
        os.rmdir(tmp_path / "proj")
    else:
        (tmp_path / "call_review.json").write_text(json.dumps({"service_id": "svc", "identity": ME}))
    arm(world)
    phone_call(world)
    tick(world, T0 + 1000)
    text, kb = only(world)
    assert kb is None and "Tap" not in text


def test_a_message_telegram_refuses_for_a_day_is_dropped(world, monkeypatch):
    ok = telegram.send
    monkeypatch.setattr(telegram, "send", lambda *a, **k: None)
    arm(world)
    cut(world)
    for i in range(290):
        tick(world, T0 + 3000 + i * 300)
    monkeypatch.setattr(telegram, "send", ok)
    tick(world, T0 + 3000 + 290 * 300)
    assert world.sent == []


def test_without_a_bot_only_the_bell_has_it(world, monkeypatch):
    monkeypatch.setattr(config, "TOKEN", "")
    arm(world)
    cut(world)
    tick(world, T0 + 3000)
    assert world.sent == [] and len(notices.feed()) == 1


def test_it_reaches_telegram_from_a_dashboard_too_as_plain_words(world, monkeypatch):
    monkeypatch.setattr(notices, "away", lambda *a, **k: False)
    arm(world)
    cut(world)
    tick(world, T0 + 3000)
    only(world)
    assert world.how == [{"markdown": False}]               # a room's name is an outside word


def test_only_you_can_read_the_file_with_the_addresses(world, tmp_path):
    known(world)
    path = tmp_path / "call_review_state.json"
    assert WIFI in path.read_text() and path.stat().st_mode & 0o777 == 0o600


def test_the_day_without_the_log_starts_over_once_it_answers(world, capsys):
    arm(world)
    for hour in range(40):
        world.down = None if hour == 20 else "unreachable"
        for m in range(12):
            tick(world, T0 + hour * 3600 + m * 300)
    assert world.sent == []
    assert capsys.readouterr().err.count("can't read") == 2


def test_the_quiet_digest_outlives_turning_the_feature_off(world, tmp_path):
    notices.emit("call_lag", "call:PA_1", title="den")
    assert len(notices.held(0, time.time() + 60)) == 1
    (tmp_path / "call_review.json").unlink()
    assert notices.held(0, time.time() + 60) == []


def test_boot_starts_one_loop(monkeypatch):
    ran = []
    monkeypatch.setattr(callreview, "_started", False)
    monkeypatch.setattr(callreview, "_loop", lambda: ran.append(1))
    callreview.boot()
    callreview.boot()
    for th in [x for x in threading.enumerate() if x.name == "callreview"]:
        th.join(5)
    assert ran == [1]


def test_the_digest_leaves_it_out_but_pop_up_and_sound_still_follow_settings(world):
    arm(world)
    cut(world)
    tick(world, T0 + 3000)
    row, = notices.feed()
    assert row["subject"] == "call:PA_1"
    assert (row["verb"], row["tier"], row["source"]) == ("CALL LAGGED", "news", "bridge")    # a session's row would try to open one
    assert notices.VERBS["call_blind"] == "CALLS UNCHECKED" and notices.CATALOG["call_blind"] == notices.CATALOG["call_lag"]
    assert notices.prefs()["events"]["calls"] == {"pop": False, "sound": "none", "tg": "always"}
    assert notices.held(0, T0 * 2) == []
    assert "quiet" not in row["meta"]                       # the dashboard never pops or chimes a row marked quiet


def test_a_log_that_answers_again_takes_back_the_unsent_warning(world, monkeypatch):
    ok = telegram.send
    monkeypatch.setattr(telegram, "send", lambda *a, **k: None)     # offline: neither answers
    arm(world)
    world.down = "unreachable"
    for i in range(290):
        tick(world, T0 + i * 300)
    monkeypatch.setattr(telegram, "send", ok)
    world.down = None
    tick(world, T0 + 290 * 300)
    assert world.sent == []


@pytest.mark.parametrize("first,second,words,head", [
    (("Safari", "iOS"), ("Firefox", "Mac OS X"), "fix at 1200", "Firefox on Mac"),
    (("Firefox", "Mac OS X"), ("Chrome", "Mac OS X"), "join from Firefox", "Chrome on Mac")])
def test_the_device_that_was_cut_is_the_one_named_and_advised(world, monkeypatch, first, second, words, head):
    """Two devices within five minutes are one call; only the second is cut."""
    known(world)
    monkeypatch.setitem(callreview._FIX, "at", "")
    monkeypatch.setattr(callreview, "firefox_fix", lambda start: callreview._FIX.update(at=f"fix at {round(start - FAR)}") or "at")
    world.join(FAR, *first, pid="PA_2")
    world.pair(FAR + 1, "udp", VPN, pid="PA_2")
    world.late(FAR + 500, 3, pid="PA_2")                    # not the worst of it
    world.leave(FAR + 1100, 1099, pid="PA_2")
    cut(world, t=FAR + 1200, leave=600, pid="PA_3", browser=second[0], os_=second[1])
    tick(world, FAR + 3000)
    text = only(world)[0]
    assert text.split("\n")[1].endswith(f"· {head}") and words in text.split("What to do:")[1]


def test_a_lesson_that_contradicts_a_known_address_teaches_nothing(world):
    known(world)
    text = later(world, FAR, (1, "pair", "udp", VPN), (11, "fall_back"), (12, "pair", "tcp", CAFE))     # the VPN dropped
    assert "UDP, through the VPN, then TCP. I can't tell" in text
    text = later(world, FAR + 9000, (1, "pair", "udp", "192.0.2.45"), (11, "fall_back"), (12, "pair", "tcp", WIFI), pid="PA_3")
    assert "UDP, then TCP, direct. I can't tell" in text


def test_a_stay_the_server_never_closed_ends_at_its_last_line_not_hours_later(world):
    arm(world)
    world.join(T0)
    world.pair(T0 + 1, "udp", WIFI)
    world.fall_back(T0 + 11)
    world.add(T0 + 1200, "some other line")                 # the server died here
    world.add(T0 + 600, "a line out of order")
    world.lines.append({"timestamp": world.lines[-1]["timestamp"], "payload": f"plain words about {ME}"})
    world.join(T0 + 8 * 3600, pid="PA_2")                   # a good call that evening
    world.leave(T0 + 8 * 3600 + 600, 599, pid="PA_2")
    for i in range(110):
        tick(world, T0 + i * 300)
    assert "(20 min)" in only(world)[0]


def test_a_stay_the_server_never_closed_is_reviewed_after_ordinary_calls_too(world):
    arm(world)
    later(world, T0, room="attic", pid="PA_0")
    world.join(T0 + 2000)
    world.fall_back(T0 + 2011)
    world.add(T0 + 3200, "some other line")                 # the server died here
    later(world, T0 + 9000, pid="PA_2")
    assert "(20 min)" in only(world)[0]


def test_a_stay_the_server_never_closed_and_a_quick_rejoin_are_one_call(world):
    arm(world)
    world.join(T0)
    world.fall_back(T0 + 11)
    world.add(T0 + 1200, "some other line")
    world.join(T0 + 1260, pid="PA_2")
    world.leave(T0 + 1800, 539, pid="PA_2")
    tick(world, T0 + 3000)
    assert "(30 min)" in only(world)[0]


def test_the_slow_route_is_left_over_from_a_long_call_too(world):
    arm(world)
    cut(world, leave=2 * 3600)                              # it fell back in its first minute
    tick(world, T0 + 7200 + 301)
    assert "left over" in later(world, T0 + 7200 + 360, (0, "fall_back"), (1, "pair", "tcp", VPN))


def test_nothing_is_left_over_from_a_call_you_are_still_in(world):
    known(world)
    cut(world, t=FAR, leave=3000, pid="PA_2", room="attic")
    assert "left over" not in later(world, FAR + 600, (0, "fall_back"), (1, "pair", "tcp", VPN), pid="PA_3")


def test_a_choice_outlives_turning_the_feature_off(world, tmp_path):
    notices.set_prefs({"events": {"calls": {"tg": "off"}}})
    cfg = (tmp_path / "call_review.json").read_text()
    (tmp_path / "call_review.json").unlink()
    assert "calls" not in notices.set_prefs({"away_min": 10})["events"]
    (tmp_path / "call_review.json").write_text(cfg)
    p = notices.prefs()
    assert p["events"]["calls"]["tg"] == "off" and p["away_min"] == 10


def test_a_sleep_between_two_tries_is_not_a_day_of_them(world, monkeypatch):
    ok = telegram.send
    monkeypatch.setattr(telegram, "send", lambda *a, **k: None)
    arm(world)
    cut(world)
    tick(world, T0 + 3000)
    tick(world, T0 + 2 * 86400)                             # awake again, the network not up yet
    monkeypatch.setattr(telegram, "send", ok)
    tick(world, T0 + 2 * 86400 + 300)
    only(world)


def test_it_says_which_day_as_a_review_can_come_days_later(world):
    arm(world)
    phone_call(world)
    tick(world, T0 + 3 * 86400)
    day = f"{datetime.fromtimestamp(T0):%a} {datetime.fromtimestamp(T0).day} {datetime.fromtimestamp(T0):%b}"
    text, kb = only(world)
    assert text.split("\n")[1].startswith(f"den · {day}, {datetime.fromtimestamp(T0):%H:%M} to ")
    case = callreview.take(kb["inline_keyboard"][0][0]["callback_data"][3:])
    assert day in case["prompt"] and day in case["title"] and day in notices.feed()[0]["title"]


def test_a_held_review_still_gets_its_day_of_tries(world, monkeypatch):
    ok, night = telegram.send, [True]
    monkeypatch.setattr(notices, "quiet", lambda *a, **k: night[0])
    arm(world)
    cut(world)
    tick(world, T0 + 3000)
    night[0] = False                                        # the laptop slept through the weekend
    monkeypatch.setattr(telegram, "send", lambda *a, **k: None)
    tick(world, T0 + 3 * 86400)
    tick(world, T0 + 3 * 86400 + 80000)
    monkeypatch.setattr(telegram, "send", ok)
    tick(world, T0 + 3 * 86400 + 80300)
    only(world)


def test_a_call_in_another_room_does_not_hide_one_the_server_never_closed(world):
    arm(world)
    world.join(T0)
    world.fall_back(T0 + 11)
    world.add(T0 + 1200, "some other line")                 # the server died here
    later(world, T0 + 3000, pid="PA_2", room="attic")
    assert world.sent == []
    world.join(T0 + 9000, pid="PA_3")
    world.leave(T0 + 9600, 599, pid="PA_3")
    tick(world, T0 + 10000)
    tick(world, T0 + 10300)
    assert "den" in only(world)[0] and "(20 min)" in world.sent[0][0]


def test_a_call_is_not_reviewed_again_as_its_joinings_age_out_of_reach(world):
    """A leaving counts from seconds after the joining, so two stays can change order a day later."""
    arm(world)
    cut(world, leave=1200)
    world.join(T0 + 5, pid="PA_2")
    world.leave(T0 + 30, 20, pid="PA_2")
    for i in range(6, 330):
        tick(world, T0 + i * 300)
    only(world)


def test_a_lost_stay_given_up_and_later_closed_brings_no_second_review(world):
    arm(world)
    cut(world, leave=600)
    world.join(T0 + 700, pid="PA_2")                        # the server dies: no leaving
    world.add(T0 + 720, "some other line", pid="PA_2")
    for i in range(26):
        tick(world, T0 + i * 3600)                          # given up after a day, so the first stay is told alone
    only(world)
    world.join(T0 + 90100, pid="PA_3")                      # which gives the lost one its end
    world.leave(T0 + 90400, 299, pid="PA_3")
    tick(world, T0 + 91000)
    only(world)


def test_the_list_of_finished_calls_does_not_grow_for_ever(world, tmp_path):
    arm(world)
    for day in range(12):
        later(world, T0 + day * 86400, pid=f"PA_{day}")
    done = json.loads((tmp_path / "call_review_state.json").read_text())["done"]
    assert "PA_11" in done and "PA_1" not in done


# --- the edges the tests above fake ------------------------------------------------

@pytest.mark.parametrize("pref,began,want", [
    (None, 0, "missing"), ('// user_pref("%s", true);', 0, "missing"), ('user_pref("%s", true);', -100, "stale"),
    ('user_pref("%s", true);', 100, "failed"), ('user_pref("%s", true);', 900, "unsure"), ('user_pref("%s", true);', None, "unsure")])
def test_firefox_fix(monkeypatch, tmp_path, pref, began, want):
    written = 1_798_700_000
    old = callreview.FIREFOX
    monkeypatch.setattr(callreview, "FIREFOX", str(tmp_path))
    if pref:
        os.makedirs(tmp_path / "Profile")
        (tmp_path / "Profile" / "user.js").write_text(pref % callreview.PREF)
        os.utime(tmp_path / "Profile" / "user.js", (written, written))
    ps = "Thu Dec 31 03:26:35 2026     /sbin/launchd\n"
    if began is not None:
        ps += f"{time.strftime('%a %b %d %H:%M:%S %Y', time.localtime(written + began))}     {tmp_path}/Firefox.app/Contents/MacOS/firefox -no-remote\n"
    how = []
    assert old.endswith("/Library/Application Support/Firefox Workspaces") and callreview.PREF == "media.peerconnection.ice.default_address_only"
    monkeypatch.setattr(callreview.subprocess, "run", lambda a, **k: how.append({**k, "ask": a}) or types.SimpleNamespace(stdout=ps))
    assert callreview.firefox_fix(written + 500) == want
    assert all(k["ask"] == ["ps", "-axo", "lstart=,command="] and k["env"]["LC_ALL"] == "C" for k in how)      # or the month's name is in the user's language


def test_service_logs_reads_every_page_from_the_first_link(monkeypatch):
    pages = {None: {"lines": [1, 2], "olderPageToken": "p2"}, "p2": {"lines": [3]}}
    monkeypatch.setattr(rivendell, "_workers", {"one": "W"})
    asked = []
    monkeypatch.setattr(rivendell, "_tool", lambda w, name, args: asked.append((w, name, args)) or pages[args.get("pageToken")])
    assert rivendell.service_logs("svc", "x", 2) == [1, 2, 3]
    assert asked[0] == ("W", "get_service_logs", {"serviceId": "svc", "search": "x", "sinceHours": "2", "limit": "1000"})
    pages["p2"]["olderPageToken"] = "p2"                    # a log that never ends
    assert len(rivendell.service_logs("svc", "x", 2)) == 11
    monkeypatch.setattr(rivendell, "_workers", {})
    with pytest.raises(rivendell.TasksError):
        rivendell.service_logs("svc", "x", 2)


def test_the_investigate_tap_starts_one_session_with_the_timeline(world, monkeypatch):
    started, said, bare = [], [], []
    monkeypatch.setattr(dispatch.state, "active", {})
    monkeypatch.setattr(dispatch, "answer_cb", lambda cid, text="": said.append(text))
    monkeypatch.setattr(dispatch, "edit_markup", lambda *a: bare.append(a))
    monkeypatch.setattr(dispatch.tgtopics, "thread_for", lambda chat, sid: 77)
    monkeypatch.setattr(dispatch.tglive, "start", lambda chat, sess, prompt, **k: started.append((sess["cwd"], prompt, sess["title"], k)))
    arm(world)
    phone_call(world)
    tick(world, T0 + 1000)
    data = only(world)[1]["inline_keyboard"][0][0]["callback_data"]
    for i in range(2):
        dispatch.state.active[555] = "/other"
        dispatch.handle_callback({"id": "c", "data": data, "message": {"message_id": 1, "chat": {"id": 555}}})
        for th in [x for x in threading.enumerate() if x.name.startswith("Thread-")]:
            th.join(5)
        # What you type next goes to the investigation; a tap that starts nothing moves nothing.
        assert dispatch.state.active[555] == ("/other" if i else started[0][0])
    assert len(started) == 1 and started[0][0].endswith("proj") and "Timeline" in started[0][1]
    assert started[0][2].startswith("Laggy call: den · ") and started[0][2].endswith(" · 10 min") and started[0][3] == {"thread": 77}
    assert bare == [(555, 1, None)]                         # the button goes with the tap
    assert said == ["Starting…", "Already started, or too old."]


def test_the_loop_outlives_an_odd_line_and_says_only_what_kind(monkeypatch, capsys):
    looks, naps = [], []

    def look():
        looks.append(1)
        raise ValueError(f"odd line from {WIFI}")

    def nap(s):
        naps.append(s)
        if len(looks) == 2:
            raise SystemExit
    monkeypatch.setattr(callreview, "tick", look)
    monkeypatch.setattr(callreview.time, "sleep", nap)
    with pytest.raises(SystemExit):
        callreview._loop()
    err = capsys.readouterr().err
    assert naps == [60, 300, 300]                           # the links connect first, then every five minutes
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
