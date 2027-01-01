"""Whose ElevenLabs key a recording runs on (bridge/dictation_node.py): a real second machine in
another process, with its own key, ledger and settings, over the real TLS node port. Each machine
has a fake ElevenLabs of its own that takes only that machine's key, so a key on the wrong machine
shows."""
import json

import pytest

from bridge import config, dictation as d, dictation_node as dn, node_client, node_trust, store
from tests.fake_elevenlabs import GOOD, Fake
from tests.test_dictation import fake, pcm  # noqa: F401 - a fixture
from tests.test_node_access import Node, _join

ARDAS = "sk_arda_abcdef0123456789abcdef0123456789"
CHAT = config.DASH_CHAT_ID


@pytest.fixture
def arda(fake, monkeypatch, tmp_path):  # noqa: F811
    """A paired machine with a key of its own, this one with another."""
    hub = tmp_path / "hub"
    hub.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(hub))
    for name in ("_online", "_refused", "_told"):
        monkeypatch.setattr(node_client, name, {})
    monkeypatch.setattr(node_trust, "_address_toward", lambda target: None)
    el = Fake(good=ARDAS, says=("From Arda, uh, here.",)).run()
    monkeypatch.setenv("ELEVENLABS_API", el.url)
    n = Node(tmp_path)
    n.el = el
    n.py = lambda code: n.do(f"__import__('bridge.dictation', fromlist=['x']).{code}")
    n.py(f"set_key({ARDAS!r})")
    n.do("node_trust.set_name('Arda')")
    yield n
    n.close()
    el.shutdown()


def chat(node, how="runs"):
    s = store.create_session(CHAT, "/p", origin=f"mirror:{node}" if how == "mirror" else "dashboard")
    if how == "runs":
        store.set_node(s["id"], {"id": node, "project": {node: "/p"}})
    return s["id"]


def refused(fn, *a, **kw):
    with pytest.raises(d.DictationError) as e:
        fn(*a, **kw)
    said = json.dumps(e.value.body())
    assert GOOD not in said and ARDAS not in said
    return e.value


def used(n):
    return n.py("usage()")["today"]


@pytest.mark.parametrize("how", ["runs", "mirror"])
def test_a_chat_on_a_node_with_a_key_uses_it_from_start_to_end(arda, fake, how):  # noqa: F811
    _join(arda, "lan", manage=True)
    d.save({"language": "nl", "vocabulary": ["Mystical"]})
    arda.py("save({'language': 'de', 'vocabulary': ['Secret'], 'live': False, 'max_seconds': 40})")
    r = dn.start(chat(arda.id, how), clean=True)
    # its key, its limit; this machine's way of recording
    assert r["where"] == {"id": arda.id, "name": "Arda"} and r["id"].startswith(arda.id + ".")
    assert r["mode"] == "live" and r["max_seconds"] == 40 and r["leave_out"] == "nl"
    assert r["url"].startswith("ws" + arda.el.url[4:]) and "language_code=nl" in r["url"] and "keyterms=Mystical" in r["url"]
    assert "Secret" not in r["url"] and "note" not in r and r["usage"]["today"]["cap_seconds"] == 1800
    assert ARDAS not in json.dumps(r) and not fake.asked and used(arda)["held"] == 40
    dn.finish(r["id"], 3)
    assert used(arda)["held"] == 0 and 0 < used(arda)["seconds"] <= 3 and d.usage()["today"]["seconds"] == 0


def test_a_batch_recordings_sound_goes_there_and_its_words_come_back(arda, fake):  # noqa: F811
    _join(arda, "lan", manage=True)
    d.save({"live": False})
    r = dn.start(chat(arda.id), clean=True)
    assert r["mode"] == "batch" and "url" not in r
    arda.el.fail = {"batch": "busy"}
    e = refused(dn.transcribe, r["id"], pcm(2), True)
    assert e.code == "busy" and "Arda" in str(e)
    arda.el.fail = {}
    d.save({"live": True})                              # changed meanwhile: it stays where, and what, it was
    got = dn.transcribe(r["id"], pcm(2), True)
    assert got["text"] == "From Arda, here." and got["usage"]["today"]["seconds"] == 2
    assert pcm(2) in arda.el.batches[-1] and not fake.batches
    assert d.usage()["today"]["seconds"] == 0
    again = dn.transcribe(r["id"], pcm(2), True)         # the answer got lost on the way here: said again, for nothing
    assert again["text"] == got["text"] and again["usage"] == got["usage"] and len(arda.el.batches) == 2
    dn.finish(r["id"], 0)
    assert refused(dn.transcribe, r["id"], pcm(2), True).code == "done"
    r = dn.start(chat(arda.id))                          # nothing asked to be tidied: every word
    assert "leave_out" not in r


def test_a_long_upload_fits_through_the_node_port(arda):
    from bridge import node_peer
    _join(arda, "lan", manage=True)
    d.save({"live": False, "max_seconds": None})
    arda.py("save({'max_seconds': None, 'daily_minutes': None, 'monthly_minutes': None})")
    assert dn.start(chat(arda.id))["max_seconds"] == d.LENT_S
    assert (d.LENT_S + 2) * d.BYTES_PER_S < node_peer.MAX_BODY


def test_no_key_there_falls_back_and_no_key_anywhere_says_so(arda, fake):  # noqa: F811
    _join(arda, "lan", manage=True)
    arda.py("set_key(None)")
    sid = chat(arda.id)
    r = dn.start(sid)
    assert "where" not in r and "note" not in r and "." not in r["id"] and fake.asked
    assert dn.others() == [{"id": arda.id, "name": "Arda", "key": "none"}]
    d.set_key(None)
    e = refused(dn.start, sid)
    assert e.code == "no_key" and "Arda" in str(e) and "Settings ▸ Voice" in str(e)
    assert "Arda" not in str(refused(dn.start, chat("")))


@pytest.mark.parametrize("there, code, words", [
    ("save({'enabled': False})", "off", "Voice input is off on Arda"),
    ("_hold('live', False, {'monthly_minutes': None, 'daily_minutes': 30, 'max_seconds': 1799})", "limit", "limit for today"),
    ("set_key('sk_wrong_0123456789abcdef')", "bad_key", "Arda's ElevenLabs key"),
])
def test_a_node_that_says_no_is_named_and_no_other_key_is_spent(arda, fake, there, code, words):  # noqa: F811
    _join(arda, "lan", manage=True)
    arda.py(there)
    e = refused(dn.start, chat(arda.id))
    assert e.code == code and words in str(e) and e.extra["where"] == "Arda"
    assert not fake.asked and d.usage()["today"]["held"] == 0


def test_the_phones_own_id_ends_one_that_was_let_in_there(arda, fake):  # noqa: F811
    """All it has when the answer to its start got lost between here and the phone."""
    _join(arda, "lan", manage=True)
    dn.start(chat(arda.id), far=True, rid="a" * 32)
    assert used(arda)["held"] > 0
    dn.finish("a" * 32, 0)
    assert used(arda)["held"] == 0
    assert refused(dn.finish, "b" * 32, 0).code == "gone"


def test_a_recording_longer_than_what_is_left_there_says_so_all_the_way(arda, fake):  # noqa: F811
    """The phone words it itself (shared/dictation/keys.ts), from `limit` and `left`."""
    _join(arda, "lan", manage=True)
    arda.py("save({'daily_minutes': 1})")
    e = refused(dn.start, chat(arda.id), need=75)
    assert e.code == "limit" and "only 1:00" in str(e) and (e.extra["limit"], e.extra["left"]) == ("daily", 60)


def test_out_of_credit_there_is_no_reason_to_spend_ours(arda, fake):  # noqa: F811
    _join(arda, "lan", manage=True)
    arda.el.fail = {"token": "no_credit"}
    e = refused(dn.start, chat(arda.id))
    assert e.code == "no_credit" and "Arda" in str(e) and not fake.asked


@pytest.mark.parametrize("grant", [{"level": "work"}, {"level": "run"}])
def test_a_lower_access_is_no_way_to_its_key(arda, fake, grant):  # noqa: F811
    _join(arda, "lan", **grant)
    # Also when this machine believes it has more than it does.
    for believed in (grant["level"], "admin"):
        node_trust.update_remote(arda.id, level=believed)
        node_client._mark(arda.id, True)
        r = dn.start(chat(arda.id))
        assert "where" not in r and "note" not in r
    assert not arda.el.asked and used(arda)["held"] == 0
    assert dn.others()[0]["key"] == "no_access"


def test_a_teammates_machine_isnt_either(arda, fake):  # noqa: F811
    arda.do("node_trust.set_access({'who': 'invited'})")
    _join(arda, "lan", kind="guest", level="run")
    node_trust.update_remote(arda.id, level="admin")
    node_client._mark(arda.id, True)
    assert "where" not in dn.start(chat(arda.id))
    assert not arda.el.asked


def test_unreachable_falls_back_with_a_note_and_a_running_one_stays_there(arda, fake):  # noqa: F811
    _join(arda, "lan", manage=True)
    d.save({"live": False})
    sid = chat(arda.id)
    r = dn.start(sid)
    arda.p.kill()
    arda.p.wait(5)
    assert refused(dn.finish, r["id"], 1).status == 503         # said again later, not lost
    e = refused(dn.transcribe, r["id"], pcm(1))
    assert e.code == "node" and "Arda" in str(e) and not fake.batches
    new = dn.start(sid)
    assert "where" not in new and "Arda doesn't answer" in new["note"] and "this computer's" in new["note"]
    assert dn.others()[0]["key"] == "away"
    d.set_key(None)
    assert refused(dn.start, sid).code == "no_key"
    node_trust.remove_remote(arda.id)
    assert refused(dn.finish, r["id"], 1).status == 404         # nobody left to tell
    assert "note" not in refused(dn.start, sid).body()


@pytest.mark.parametrize("answer", [(404, {"error": "not found"}), (200, {"key_set": True, "settings": {"enabled": True}})])
def test_an_older_node_is_not_asked_to_record(arda, fake, monkeypatch, answer):  # noqa: F811
    _join(arda, "lan", manage=True)
    asked = []
    monkeypatch.setattr(dn, "_ask", lambda node, method, sub="", *a, **kw: asked.append((method, sub)) or answer)
    r = dn.start(chat(arda.id))
    assert "older Mystical" in r["note"] and "where" not in r and asked == [("GET", "")]


def test_an_answer_lost_on_the_way_lets_go_of_its_time_there(arda, fake, monkeypatch):  # noqa: F811
    _join(arda, "lan", manage=True)
    real, lost = dn._ask, []

    def ask(node, method, sub="", *a, **kw):
        got = real(node, method, sub, *a, **kw)
        if sub == "start":
            lost.append(got)
            return 0, {}
        return got
    monkeypatch.setattr(dn, "_ask", ask)
    r = dn.start(chat(arda.id))
    assert "where" not in r and lost[0][0] == 200
    for _ in range(100):
        if used(arda)["held"] == 0:
            break
        __import__("time").sleep(0.05)
    assert used(arda)["held"] == 0


def test_nothing_from_the_node_turns_a_voice_switch_on_here(arda):
    _join(arda, "lan", manage=True)
    arda.py("save({'voice_permissions': True, 'voice_questions': True, 'auto_send': True}, ['voice_permissions', 'voice_questions'])")
    r = dn.start(chat(arda.id))
    assert not any(k.startswith("voice") or k in ("auto_send", "settings") for k in r)
    s = d.settings()
    assert not (s["voice_permissions"] or s["voice_questions"] or s["auto_send"])
    assert not set(d.HOW) & {"enabled", "auto_send", "voice_questions", "voice_permissions", "daily_minutes", "monthly_minutes", "max_seconds"}


def test_what_a_machine_brings_along_is_checked_there(arda):
    _join(arda, "lan", manage=True)

    def ask(**body):
        return dn._ask(arda.id, "POST", "start", body)
    assert ask(**{"as": {"language": "xx"}})[0] == 400
    assert ask(id="../x")[0] == 400
    got = ask(id="a" * 32, **{"as": {"max_seconds": 9999, "daily_minutes": None, "enabled": True, "voice_permissions": True}})[1]
    assert got["max_seconds"] == 300 and arda.py("settings()")["voice_permissions"] is False
    assert ask(id="a" * 32)[0] == 400                           # taken


def test_a_chat_that_runs_here_asks_nobody(arda, fake, monkeypatch):  # noqa: F811
    _join(arda, "lan", manage=True)
    monkeypatch.setattr(dn, "_ask", lambda *a, **kw: pytest.fail("asked another machine"))
    for sid in (chat(""), None, "nope"):
        assert "where" not in dn.start(sid)
    d.save({"enabled": False})
    assert refused(dn.start, chat(arda.id)).code == "off"       # off here is off, whatever the node says


def test_the_phone_gets_the_same_answer_with_this_machines_name(arda, fake):  # noqa: F811
    _join(arda, "lan", manage=True)
    node_trust.set_name("Gondor")
    sid = chat(arda.id)
    r = dn.start(sid, True, far=True)
    assert r["where"]["name"] == "Arda" and not fake.asked
    dn.finish(r["id"], 0)
    d.save({"live": False, "max_seconds": None, "daily_minutes": None})
    assert dn.start(chat(""), far=True)["max_seconds"] == d.LENT_S     # its upload has to fit
    arda.p.kill()
    arda.p.wait(5)
    assert "so this uses Gondor's ElevenLabs key" in dn.start(sid, far=True)["note"]
    d.set_key(None)
    e = refused(dn.start, sid, far=True)
    assert e.code == "no_key" and "nor Gondor has" in str(e) and "this computer" not in str(e)


def test_clean_up_goes_along_and_is_paid_there(arda, fake):  # noqa: F811
    _join(arda, "lan", manage=True)
    sid = chat(arda.id)
    d.save({"clean_up": True})
    r = dn.start(sid, True, True)
    assert r["clean_up"] is True and "transcript_edit=" in r["url"]
    assert "clean_up" not in dn.start(sid, True)
    d.save({"live": False})
    arda.el.edits = {"From Arda, uh, here.": "From Arda."}
    got = dn.transcribe(dn.start(sid, True, True)["id"], pcm(1), True)
    assert (got["text"], got["edited"]) == ("From Arda, here.", "From Arda.")
    assert not fake.asked
