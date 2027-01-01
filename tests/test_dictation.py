"""bridge/dictation.py against a fake ElevenLabs (tests/fake_elevenlabs.py): the key stays in,
the caps hold for two tabs and for ones that never came back, and refusals read as what they are."""
import json
import os
import stat
import threading
import time

import pytest

from bridge import config, dictation as d, reports, store
from tests.fake_elevenlabs import GOOD, Fake


@pytest.fixture
def fake(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "BRIDGE_DB", str(tmp_path / "bridge.db"))
    d._account.clear()
    store.init()
    f = Fake().run()
    monkeypatch.setattr(config, "ELEVENLABS_API", f.url)
    d.set_key(GOOD)
    yield f
    f.shutdown()


@pytest.fixture
def clock(monkeypatch):
    t = [1_797_300_000.0]
    monkeypatch.setattr(d, "_now", lambda: t[0])
    return t


def refused(fn, *a):
    with pytest.raises(d.DictationError) as e:
        fn(*a)
    assert GOOD not in str(e.value) and GOOD not in json.dumps(e.value.body())
    return e.value.code


def pcm(seconds):
    return b"\0\1" * int(d.RATE * seconds)


# --- settings ---------------------------------------------------------------------------

def test_defaults_live_is_on_and_every_voice_switch_is_off(fake):
    s = d.settings()
    assert s["enabled"] and s["live"]
    assert not (s["auto_send"] or s["voice_questions"] or s["voice_permissions"])
    assert (s["monthly_minutes"], s["daily_minutes"], s["max_seconds"]) == (120, 30, 300)


def test_the_push_to_talk_keys_are_a_chord_or_none(fake):
    assert d.settings()["push_to_talk"] == "Control+Alt+V"
    for ok in ("Ctrl+Shift+Alt+M", "Alt+Q", "F9", "Control+;", None):
        d.save({"push_to_talk": ok})
        assert d.settings()["push_to_talk"] == ok
    for bad in ("V", "Shift+V", "Control+Alt+", "<b>", "Control+Alt+V V", 5, True, ""):
        assert refused(d.save, {"push_to_talk": bad}) == "bad"


def test_each_switch_moves_alone_and_the_two_that_answer_need_their_own_yes(fake):
    d.save({"auto_send": True})
    assert refused(d.save, {"voice_questions": True}) == "confirm"
    assert refused(d.save, {"voice_permissions": True}, ["voice_questions"]) == "confirm"
    d.save({"voice_questions": True}, ["voice_questions"])
    s = d.settings()
    assert s["voice_questions"] and not s["voice_permissions"]
    # one change of the two is no way round, and nothing of a refused change is kept
    assert refused(d.save, {"live": False, "voice_permissions": True}) == "confirm"
    assert d.settings()["live"]
    d.save({"voice_questions": False})                  # off needs no yes
    d.save({"voice_permissions": True}, ["voice_permissions"])
    s = d.settings()
    assert s["voice_permissions"] and not s["voice_questions"] and s["auto_send"]


def test_a_damaged_file_neither_lifts_a_cap_nor_turns_a_switch_on(fake):
    d._write({"settings": {"monthly_minutes": "lots", "daily_minutes": -4, "max_seconds": True, "voice_permissions": 1}})
    s = d.settings()
    assert (s["monthly_minutes"], s["daily_minutes"], s["max_seconds"]) == (120, 30, 300)
    assert s["voice_permissions"] is False


def test_words_are_cleaned_and_held_to_what_elevenlabs_takes(fake):
    d.save({"vocabulary": [" Mystical ", "mystical", "", "Rivendell\nAPI"]})
    assert d.settings()["vocabulary"] == ["Mystical", "Rivendell API"]
    for bad in (["x" * 51], [f"w{i}" for i in range(101)], ["a b c d e f"], ["a<b"], ["y" * 49 + str(i) for i in range(25)], "word"):
        assert refused(d.save, {"vocabulary": bad}) == "bad"


# --- the key ----------------------------------------------------------------------------

def test_the_key_never_leaves(fake, capfd):
    path = d._path()
    assert stat.S_IMODE(os.stat(path).st_mode) == 0o600
    d.save({"vocabulary": ["Mystical"]})
    seen = [d.state(), d.state(private=False), d.start(), d.test(), d.account()]
    for f in ("bad_key", "no_permission", "odd"):
        fake.fail = {"token": f, "account": f}
        refused(d.start)
    out = json.dumps(seen)
    assert GOOD not in out and GOOD not in "".join(capfd.readouterr())
    assert d.state()["key_hint"] == "…" + GOOD[-4:] and "key_hint" not in d.state(private=False)
    assert GOOD not in json.dumps(reports._scrub({"m": f"boom {GOOD}"}, reports._secrets()))
    d.set_key(None)
    assert not d.state()["key_set"] and GOOD not in open(path).read()
    assert refused(d.start) == "no_key"


def test_a_redirect_doesnt_carry_the_key_off(fake):
    other = Fake().run()
    fake.fail = {"token": f"redirect:{other.url}/v1/single-use-token/realtime_scribe"}
    refused(d.start)
    assert other.asked == []
    other.shutdown()


def test_the_key_goes_over_https_only(fake, monkeypatch):
    monkeypatch.setattr(config, "ELEVENLABS_API", "http://api.elevenlabs.io")
    assert refused(d.start) == "address"


def test_a_snapshot_and_move_leave_the_key_behind():
    from bridge import move
    assert "dictation.json" not in move._STATE_FILES
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    assert '"dictation.json"' in open(os.path.join(root, "bin", "bridge-snapshot")).read()


@pytest.mark.parametrize("where, how, code", [
    ("token", "bad_key", "bad_key"), ("token", "no_permission", "no_permission"),
    ("token", "no_permission_403", "no_permission"), ("token", "no_credit", "no_credit"),
    ("token", "busy", "busy"), ("token", "odd", "refused"), ("token", "hang_up", "network"),
    ("ws", "quota_exceeded", "no_credit"), ("ws", "unaccepted_terms", "terms"), ("ws", "auth_error", "bad_key"),
])
def test_the_test_says_what_is_wrong(fake, where, how, code):
    fake.fail = {where: how}
    assert refused(d.test) == code
    assert d.usage()["month"]["seconds"] == 0


def test_the_test_passes_costs_nothing_and_needs_no_wider_key(fake):
    fake.fail = {"account": "no_permission"}
    assert d.test() == {"ok": True, "account": None}
    assert fake.sockets[0]["seconds"] == 0 and d.usage()["month"]["seconds"] == 0
    fake.fail = {}
    assert d.test()["account"]["used"] == 1200


def test_no_network(fake, monkeypatch):
    monkeypatch.setattr(config, "ELEVENLABS_API", "http://127.0.0.1:9")
    assert refused(d.test) == "network"
    assert refused(d.start) == "network"
    assert d.usage()["month"]["seconds"] == 0           # nothing held for what never began


# --- live -------------------------------------------------------------------------------

def test_a_live_start_asks_for_what_the_settings_say(fake):
    d.save({"language": "nl", "vocabulary": ["Mystical", "Rivendell API"]})
    got = d.start()
    assert got["mode"] == "live" and got["max_seconds"] == 300
    path, q, _ = fake.asked[-1]
    assert q["max_session_duration_seconds"] == ["300"]
    assert "model_id=scribe_v3_live" in got["url"] and "audio_format=pcm_16000" in got["url"]
    assert "language_code=nl" in got["url"] and "keyterms=Mystical&keyterms=Rivendell+API" in got["url"]
    d.save({"language": "mixed"})
    d.finish(got["id"], 0)
    url = d.start()["url"]
    assert "multilang_mode=true" in url and "language_code" not in url


# --- hesitation sounds ------------------------------------------------------------------

def test_fillers_are_left_out_by_default_only_where_asked(fake):
    fake.says = ["Please implement for, uh, Telegram.", "Er, done."]
    d.save({"live": False})
    assert d.settings()["leave_out_fillers"] is True

    def said(**kw):
        return d.transcribe(d.start(**kw)["id"], pcm(2), **kw)["text"]
    assert said(clean=True) == "Please implement for Telegram. Done."
    assert b'name="no_verbatim"\r\n\r\ntrue\r\n' in fake.batches[-1]
    assert said() == "Please implement for, uh, Telegram. Er, done."     # a permission's, or an older page's
    d.save({"leave_out_fillers": False})
    assert said(clean=True) == "Please implement for, uh, Telegram. Er, done."
    assert b"no_verbatim" not in fake.batches[-1] and b"no_verbatim" not in fake.batches[-2]


def test_fillers_alone_leave_nothing_and_another_language_keeps_its_words(fake):
    fake.says = ["Um, uh.", "Hmm."]
    d.save({"live": False})
    assert d.transcribe(d.start(True)["id"], pcm(1), True)["text"] == ""
    fake.says, fake.language = ["Er kommt, uh, um vier."], "deu"
    assert d.transcribe(d.start(True)["id"], pcm(1), True)["text"] == "Er kommt, um vier."


def test_live_tells_the_client_and_never_asks_v3_live_for_what_it_may_lack(fake):
    got = d.start(True)
    assert got["leave_out"] == "auto" and "no_verbatim" not in got["url"]
    d.save({"language": "nl"})
    assert d.start(True)["leave_out"] == "nl"
    assert "leave_out" not in d.start()
    d.save({"leave_out_fillers": False})
    assert "leave_out" not in d.start(True)


# --- clean-up after recording -------------------------------------------------------------

SAID, EDITED = "So, uh, fix the the login page, um, I mean the sign-in page.", "Fix the sign-in page."


def test_clean_up_is_off_until_asked_and_priced(fake):
    d.save({"live": False})
    assert d.settings()["clean_up"] is False and "clean_up" not in d.start(True, edit=True)
    d.transcribe(d.start(True, edit=True)["id"], pcm(1), True)
    assert b"transcript_edit" not in fake.batches[-1]
    d.save({"clean_up": True})
    assert d.state()["rate"] == pytest.approx(0.20 + 0.066)
    before = d.usage()["month"]["cost"]
    d.transcribe(d.start(True, edit=True)["id"], pcm(300), True)
    assert d.usage()["month"]["cost"] - before == pytest.approx(300 / 3600 * 0.266, abs=2e-4)
    # nobody asked for an edit (a card's): none is bought
    got = d.transcribe(d.start(True)["id"], pcm(1), True)
    assert "edited" not in got and b"transcript_edit" not in fake.batches[-1]
    assert len(d.INSTRUCTION) < 2000


def test_batch_answers_with_both_texts(fake):
    d.save({"live": False, "clean_up": True})
    fake.says, fake.edits = [SAID], {SAID: EDITED}
    got = d.transcribe(d.start(True, edit=True)["id"], pcm(2), True)
    assert got["text"] == "So, fix the the login page, I mean the sign-in page." and got["edited"] == EDITED
    assert d.INSTRUCTION.encode() in fake.batches[-1]


@pytest.mark.parametrize("how", ["error", "none", "refuse", "", "I'm sorry, but I can't help with that at all."])
def test_an_edit_that_goes_wrong_leaves_the_original(fake, how):
    d.save({"live": False, "clean_up": True})
    fake.says, fake.fail = [SAID], {"edit": how}
    got = d.transcribe(d.start(True, edit=True)["id"], pcm(2), True)
    assert got["text"].startswith("So, fix the") and got["edited"] is None
    assert d.usage()["today"]["seconds"] == 2               # a refusal costs nothing, the second try counts


def test_only_sounds_need_no_edit(fake):
    d.save({"live": False, "clean_up": True})
    fake.says = ["Um, uh."]
    got = d.transcribe(d.start(True, edit=True)["id"], pcm(2), True)
    assert got["text"] == "" and "edited" not in got


def test_live_asks_for_the_edit_in_its_address_only_where_asked(fake):
    d.save({"clean_up": True})
    got = d.start(True, edit=True)
    q = d.urllib.parse.parse_qs(got["url"].split("?")[1])
    assert got["clean_up"] is True and q["transcript_edit"] == [d.INSTRUCTION]
    assert "transcript_edit" not in d.start()["url"]
    d.test()
    assert "transcript_edit" not in fake.sockets[-1]["query"]


def test_a_ledger_from_before_gets_the_column(fake):
    with d.closing(store._connect()) as c:
        c.execute("ALTER TABLE dictation DROP COLUMN clean_up")
    store.init()
    d.start()
    assert d.usage()["today"]["held"] == 300


# --- the caps ---------------------------------------------------------------------------

def test_two_tabs_at_once_cant_pass_a_cap(fake):
    d.save({"daily_minutes": 6, "max_seconds": 300})
    got, errs = [], []

    def go():
        try:
            got.append(d.start()["max_seconds"])
        except d.DictationError as e:
            errs.append(e.code)
    ts = [threading.Thread(target=go) for _ in range(8)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert sorted(got) == [60, 300] and errs == ["limit"] * 6


def test_one_that_never_reports_keeps_its_time_and_a_late_report_gives_it_back(fake, clock):
    d.save({"daily_minutes": 5, "max_seconds": 300})
    rid = d.start()["id"]
    clock[0] += 3600                                    # the tab is long gone
    assert refused(d.start) == "limit"
    assert d.usage()["today"]["held"] == 300
    d.finish(rid, 12)
    u = d.usage()
    assert u["today"]["seconds"] == 12 and u["today"]["held"] == 0
    d.finish(rid, 250)                                  # said twice: counted once
    assert d.usage()["today"]["seconds"] == 12
    assert d.start()["max_seconds"] == 288


def test_a_report_is_held_to_what_was_granted_and_to_the_clock(fake, clock):
    a = d.start()["id"]
    clock[0] += 10
    d.finish(a, 9000)
    assert d.usage()["today"]["seconds"] == 12          # ten seconds went by, and two of slack
    for bad in (-1, "5", None, True, float("nan")):
        assert refused(d.finish, d.start()["id"], bad) == "bad"
    assert refused(d.finish, "nope", 1) == "gone"


def test_day_and_month_run_out_apart_and_no_limit_is_a_choice(fake, clock):
    d.save({"daily_minutes": 1, "monthly_minutes": 2, "max_seconds": None})
    for day in range(2):
        r = d.start()
        assert (r["max_seconds"], r["bound_by"]) == (60, "daily")
        clock[0] += 60
        d.finish(r["id"], 60)
        with pytest.raises(d.DictationError) as e:
            d.start()
        assert e.value.extra["limit"] == ("daily" if day == 0 else "monthly") or day == 1
        clock[0] += 86400
    with pytest.raises(d.DictationError) as e:
        d.start()
    assert e.value.extra["limit"] == "monthly" and "Raise the limit in Settings" in str(e.value)
    d.save({"daily_minutes": None, "monthly_minutes": None})
    assert d.start()["max_seconds"] == d.CEILING_S
    assert d.usage()["month"]["cap_seconds"] is None


def test_near_a_cap_it_warns(fake, clock):
    d.save({"daily_minutes": 1})
    r = d.start()
    clock[0] += 50
    d.finish(r["id"], 47)
    assert not d.usage()["today"]["warn"]
    r = d.start()
    clock[0] += 50
    d.finish(r["id"], 2)
    assert d.usage()["today"]["warn"] and not d.usage()["month"]["warn"]


# --- batch ------------------------------------------------------------------------------

def test_a_finished_recording_is_written_out_and_counted_by_its_bytes(fake):
    d.save({"live": False, "language": "nl", "vocabulary": ["Mystical", "Rivendell"]})
    r = d.start()
    assert r["mode"] == "batch" and "url" not in r and not fake.asked
    assert d.usage()["today"]["held"] == 300
    got = d.transcribe(r["id"], pcm(3))
    assert got == {"text": "Hello there.", "seconds": 3.0}
    sent = fake.batches[0]
    for part in (b'name="model_id"\r\n\r\nscribe_v3\r\n', b'name="file_format"\r\n\r\npcm_s16le_16\r\n',
                 b'name="language_code"\r\n\r\nnl\r\n', b'name="keyterms"\r\n\r\nMystical\r\n',
                 b'name="keyterms"\r\n\r\nRivendell\r\n', pcm(3)):
        assert part in sent
    u = d.usage()["today"]
    assert u["seconds"] == 3 and u["held"] == 0
    d.finish(r["id"], 0)
    assert refused(d.transcribe, r["id"], pcm(3)) == "done"
    assert GOOD.encode() not in open(config.BRIDGE_DB, "rb").read()


def test_a_recording_longer_than_it_was_let_in_for_isnt_sent(fake):
    d.save({"live": False, "max_seconds": 10})
    r = d.start()
    assert refused(d.transcribe, r["id"], pcm(12)) == "too_long"
    assert refused(d.transcribe, r["id"], b"") == "bad"
    assert refused(d.transcribe, "nope", pcm(1)) == "gone"
    assert fake.batches == []
    d.save({"live": True})
    assert refused(d.transcribe, d.start()["id"], pcm(1)) == "gone"     # a live one has no upload


def test_a_refused_one_costs_nothing_and_can_be_sent_again(fake):
    d.save({"live": False})
    r = d.start()
    fake.fail = {"batch": "busy"}
    assert refused(d.transcribe, r["id"], pcm(4)) == "busy"
    assert d.usage()["today"]["held"] == 300            # still its own
    fake.fail = {}
    assert d.transcribe(r["id"], pcm(4))["text"] == "Hello there."
    assert d.usage()["today"]["seconds"] == 4


def test_a_lost_answer_counts_and_sending_again_has_to_fit(fake):
    d.save({"live": False, "daily_minutes": 1, "max_seconds": 60})
    r = d.start()
    fake.fail = {"batch": "hang_up"}
    assert refused(d.transcribe, r["id"], pcm(40)) == "lost"
    fake.fail = {}
    assert refused(d.transcribe, r["id"], pcm(40)) == "limit"
    assert len(fake.batches) == 1
    d.finish(r["id"], 0)                                # dropped: what was sent stays counted
    assert d.usage()["today"]["seconds"] == 40


def test_words_whose_answer_got_lost_are_handed_out_again_for_nothing(fake):
    """Written out and paid for, and the connection to the page broke before it had them."""
    d.save({"live": False, "clean_up": True})
    fake.says, fake.edits = [SAID], {SAID: EDITED}
    r = d.start(True, edit=True)
    first = d.transcribe(r["id"], pcm(3), True)
    before = d.usage()
    fake.fail = {"batch": "no_credit"}                  # nothing is asked of ElevenLabs, so nothing there can refuse it
    d.save({"daily_minutes": 1})
    assert d.transcribe(r["id"], pcm(3), True) == first and first["edited"] == EDITED
    assert len(fake.batches) == 1 and d.usage()["today"]["seconds"] == before["today"]["seconds"] == 3
    assert SAID.encode() not in open(config.BRIDGE_DB, "rb").read()
    d.finish(r["id"], 0)                                # the page has them: they are let go of
    assert r["id"] not in d._words
    assert refused(d.transcribe, r["id"], pcm(3), True) == "done"
    assert d.usage()["today"]["seconds"] == 3


def test_words_nobody_asks_for_are_forgotten(fake, monkeypatch):
    monkeypatch.setattr(d, "KEEP_S", 0.2)
    d.save({"live": False})
    r = d.start()
    d.transcribe(r["id"], pcm(1))
    assert r["id"] in d._words
    until = time.monotonic() + 10
    while d._words.get(r["id"]) and time.monotonic() < until:
        time.sleep(0.02)
    assert not d._words.get(r["id"])                    # by itself, with nobody calling
    assert refused(d.transcribe, r["id"], pcm(1)) == "done"


@pytest.mark.parametrize("fails", [False, True])
def test_taken_for_left_while_it_is_written_out_its_words_stay_and_its_hold_goes(fake, fails):
    d.save({"live": False})
    r = d.start()
    fake.fail = {"batch_wait": 0.4, **({"batch": "busy"} if fails else {})}

    def upload():
        try:
            d.transcribe(r["id"], pcm(1))
        except d.DictationError:
            pass
    t = threading.Thread(target=upload)
    t.start()
    while not fake.batches:
        time.sleep(0.01)
    d.finish(r["id"], 0, left=True)
    t.join()
    assert d.usage()["today"]["held"] == 0
    if fails:
        assert refused(d.transcribe, r["id"], pcm(1)) == "done" and d.usage()["today"]["seconds"] == 0
    else:
        assert d.transcribe(r["id"], pcm(1))["text"] == "Hello there." and len(fake.batches) == 1


def test_words_of_a_cancelled_one_and_of_a_sound_file_arent_kept(fake):
    d.save({"live": False})
    r = d.start()
    fake.fail = {"batch_wait": 0.4}
    t = threading.Thread(target=d.transcribe, args=(r["id"], pcm(1)))
    t.start()
    while not fake.batches:
        pass
    d.finish(r["id"], 0)                                # thrown away while it was out
    t.join()
    fake.fail = {}
    f = d.start(need=3)
    d.transcribe(f["id"], b"no OGG", encoded=True)      # Telegram's: it never asks twice (bridge/tgvoice.py)
    assert not {r["id"], f["id"]} & set(d._words)


def test_cancelled_while_it_is_written_out(fake):
    d.save({"live": False})
    r = d.start()
    fake.fail = {"batch_wait": 0.6, "batch": "busy"}
    codes = []
    t = threading.Thread(target=lambda: codes.append(refused(d.transcribe, r["id"], pcm(2))))
    t.start()
    while not fake.batches:
        pass
    assert refused(d.transcribe, r["id"], pcm(2)) == "running"
    d.finish(r["id"], 0)
    t.join()
    assert codes == ["busy"] and d.usage()["today"]["seconds"] == 0      # it let go of its time


def test_both_ways_count_into_one_total_each_at_its_own_price(fake, clock):
    d.save({"daily_minutes": None, "monthly_minutes": None, "max_seconds": None})
    r = d.start()
    clock[0] += 1800
    d.finish(r["id"], 1800)
    d.save({"live": False, "vocabulary": ["Mystical"]})
    d.transcribe(d.start()["id"], pcm(1800))
    u = d.usage()["month"]
    assert u["seconds"] == 3600
    assert u["cost"] == pytest.approx(0.5 * 0.22 + 0.5 * (0.20 + 0.05))
    d.save({"monthly_minutes": 60})
    assert refused(d.start) == "limit"


def test_off_is_off(fake):
    d.save({"enabled": False})
    assert refused(d.start) == "off"
