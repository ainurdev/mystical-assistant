"""Voice messages to the bot as prompts (bridge/tgvoice.py), end to end against a fake Telegram and a
fake ElevenLabs on loopback. Only the turn itself is a stub: what would have run is in `bot.runs`."""
import json
import os
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl
from urllib.request import urlopen

import pytest

from bridge import config, dictation as d, dispatch, integrations, node_trust, rivendell, runner, state, store, telegram, tgask, tgfiles, tglive, tgvoice
from tests.fake_elevenlabs import GOOD
from tests.test_dictation import fake  # noqa: F401 - a fixture
from tests.test_dictation_node import ARDAS, arda, chat as node_chat, used  # noqa: F401 - a fixture
from tests.test_node_access import _join

CHAT = 555
TOKEN = "12345:SECRETTOKEN"


def ogg(seconds, serial=7, skip=312):
    """An OGG file with Opus's header and the right positions, and no sound worth the name."""
    def page(pos, body, n):
        return (b"OggS\0\0" + pos.to_bytes(8, "little", signed=True) + serial.to_bytes(4, "little")
                + n.to_bytes(4, "little") + b"\0" * 4 + bytes([1, len(body)]) + body)
    head = b"OpusHead\1\1" + skip.to_bytes(2, "little") + (48000).to_bytes(4, "little") + b"\0" * 3
    end = int(seconds * 48000) + skip
    return page(0, head, 0) + page(0, b"OpusTags", 1) + page(end // 2, b"abc", 2) + page(-1, b"mid", 3) + page(end, b"xyz", 4)


class Telegram(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self):
        super().__init__(("127.0.0.1", 0), _T)
        self.calls, self.sound, self.gate, self.refuse = [], ogg(4.2), None, set()
        self.downloads, self.ids = 0, 100
        threading.Thread(target=self.serve_forever, daemon=True).start()


class _T(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _out(self, raw, code=200):
        self.send_response(code)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        s = self.server
        assert self.path == f"/file/bot{TOKEN}/voice/file_1.oga"
        s.downloads += 1
        if s.gate:
            s.gate.wait(10)
        return self._out(b"", 404) if "download" in s.refuse else self._out(s.sound)

    def do_POST(self):
        s, method = self.server, self.path.rsplit("/", 1)[1]
        p = dict(parse_qsl(self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()))
        s.calls.append((method, p))
        if method in s.refuse:
            return self._out(b'{"ok": false, "description": "no"}', 400)
        s.ids += 1
        got = {"getFile": {"file_path": "voice/file_1.oga"}, "sendMessage": {"message_id": s.ids}}.get(method, True)
        return self._out(json.dumps({"ok": True, "result": got}).encode())


def _loopback(req, **kw):
    assert req.full_url.startswith("http://127.0.0.1:")
    return urlopen(req, **kw)


class Bot:
    def __init__(self, tg):
        self.tg, self.runs, self.n, self.busy = tg, [], 0, False

    def voice(self, seconds=4, **kw):
        self.n += 1
        msg = {"chat": {"id": CHAT, "type": "private"}, "from": {"id": CHAT}, "message_id": self.n,
               "voice": {"file_id": "F", "mime_type": "audio/ogg", "duration": seconds, "file_size": len(self.tg.sound)}, **kw}
        dispatch.on_message(msg)
        return msg

    def text(self, text, **kw):
        self.n += 1
        dispatch.on_message({"chat": {"id": CHAT, "type": "private"}, "from": {"id": CHAT}, "message_id": self.n, "text": text, **kw})

    def done(self):
        for _ in range(1000):
            if not tgvoice._lines:
                return self
            time.sleep(0.01)
        pytest.fail("the line never ended")

    @property
    def said(self):
        """What the chat shows, each message as it was last edited."""
        out, ids = [], {}
        n = 100
        for method, p in self.tg.calls:
            n += 1
            if method == "sendMessage":
                ids[str(n)] = len(out)
                out.append(p["text"])
            elif method == "editMessageText" and p["message_id"] in ids:
                out[ids[p["message_id"]]] = p["text"]
        return out

    @property
    def prompts(self):
        return [r["prompt"] for r in self.runs]


@pytest.fixture
def bot(fake, monkeypatch, tmp_path, capfd):  # noqa: F811
    tg = Telegram()
    monkeypatch.setattr(config, "TOKEN", TOKEN)
    monkeypatch.setattr(config, "API", f"http://127.0.0.1:{tg.server_address[1]}/bot{TOKEN}")
    monkeypatch.setattr(telegram, "urlopen", _loopback)
    monkeypatch.setattr(tgfiles, "urlopen", _loopback)
    monkeypatch.setattr(config, "UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setattr(state, "tg_topics", False)
    for box in (tgfiles._held, tgvoice._lines, tgvoice._mine, tgvoice._answers, tgask._asks, tgask._msgs):
        box.clear()
    b = Bot(tg)

    def start(chat_id, session, prompt, files=None, **kw):
        b.runs.append({"chat": chat_id, "sid": session["id"], "prompt": prompt, "files": files, **kw})
        return True
    monkeypatch.setattr(tglive, "start", start)
    monkeypatch.setattr(state, "is_running", lambda sid: b.busy)
    yield b
    b.done()
    tg.shutdown()
    # Whatever a test did: neither secret in the chat or the log.
    out = "".join(capfd.readouterr()) + json.dumps(tg.calls)
    assert GOOD not in out and TOKEN not in out and ARDAS not in out


def kept(tmp_path):
    return [f for _, _, files in os.walk(tmp_path / "uploads") for f in files]


FORWARDED = {"forward_origin": {"type": "user", "sender_user": {"id": 9}, "date": 1}, "forward_date": 1}


def test_a_forwarded_one_waits_as_text_and_goes_with_the_next_message(bot, fake, tmp_path):  # noqa: F811
    d.save({"clean_up": True})
    fake.says = ["Delete the, the staging database."]
    fake.edits = {"Delete the, the staging database.": "Delete it."}
    p = tmp_path / "shot.png"
    p.write_text("x")
    tgfiles.hold(CHAT, str(p))
    bot.voice(caption="do this", **FORWARDED)
    bot.done()
    assert bot.runs == [] and "Delete the, the staging database." in bot.said[-1] and "next message" in bot.said[-1]
    [name] = kept(tmp_path)
    assert name.endswith(".txt")                    # its words, not its sound
    bot.text("summarize this")
    bot.done()
    [run] = bot.runs
    assert run["prompt"] == "summarize this" and run["files"][0] == str(p) and len(run["files"]) == 2
    got = open(run["files"][1], encoding="utf-8").read()
    assert "Delete the, the staging database." in got and "do this" in got
    bot.text("and again")
    assert bot.runs[1]["files"] == []


@pytest.mark.parametrize("by_voice", [False, True])
def test_what_follows_a_forwarded_one_at_once_has_its_text(bot, monkeypatch, tmp_path, by_voice):
    go, hear = threading.Event(), tgvoice._hear

    def slow(v):
        if v["forwarded"]:
            go.wait(10)
        return hear(v)
    monkeypatch.setattr(tgvoice, "_hear", slow)
    bot.voice(**FORWARDED)
    bot.voice() if by_voice else bot.text("summarize this")
    p = tmp_path / "later.png"
    p.write_text("x")
    tgfiles.hold(CHAT, str(p))          # sent after it: goes with the one after that
    go.set()
    bot.done()
    [run] = bot.runs
    assert [f.endswith(".txt") for f in run["files"]] == [True] and tgfiles.take(CHAT) == [str(p)]


def _held_back(monkeypatch, which):
    """_hear() waits for the event for the messages `which` picks."""
    go, hear = threading.Event(), tgvoice._hear

    def slow(v):
        if which(v):
            go.wait(10)
        return hear(v)
    monkeypatch.setattr(tgvoice, "_hear", slow)
    return go


def test_a_forwarded_ones_text_never_goes_to_another_topics_prompt(bot, monkeypatch):
    b, a = {"message_thread_id": 78, "is_topic_message": True}, {"message_thread_id": 79, "is_topic_message": True}
    go = _held_back(monkeypatch, lambda v: v["thread"] == 78)
    bot.voice(**b)
    bot.text("about topic B", **b)
    bot.voice(**a, **FORWARDED)
    for _ in range(1000):
        if tgfiles._held.get(CHAT):
            break
        time.sleep(0.01)
    go.set()
    bot.done()
    assert [r["files"] for r in bot.runs] == [[], []]
    assert [p.endswith(".txt") for p in tgfiles.take(CHAT)] == [True]


def test_a_forwarded_one_kept_as_sound_goes_with_what_was_typed_at_once(bot, monkeypatch):
    go = _held_back(monkeypatch, lambda v: v["forwarded"])
    d.set_key(None)
    bot.voice(caption="from Sam", **FORWARDED)
    bot.text("summarize this")
    go.set()
    bot.done()
    [run] = bot.runs
    [sound, words] = run["files"]
    assert not sound.endswith(".txt") and "from Sam" in open(words, encoding="utf-8").read() and tgfiles.take(CHAT) == []


def test_a_forwarded_one_without_words_keeps_its_caption(bot, fake):  # noqa: F811
    fake.says = [""]
    bot.voice(caption="from Sam", **FORWARDED)
    bot.done()
    [words] = tgfiles.take(CHAT)
    assert bot.runs == [] and "from Sam" in open(words, encoding="utf-8").read()
    assert "no words" in bot.said[-1] and "caption goes with your next message" in bot.said[-1]


def test_forwarded_ones_that_end_together_are_all_kept(bot, tmp_path):
    """Each chat's line writes down what it made, at the same moment as the others."""
    errors = []

    def one(i):
        try:
            for n in range(150):
                p = tmp_path / f"{i}-{n}.txt"
                p.write_text("x")
                tgvoice._wait({"chat": CHAT, "session": {"id": f"s{i}"}}, str(p))
                p.unlink()
        except Exception as e:  # noqa: BLE001
            errors.append(e)
    was = sys.getswitchinterval()
    sys.setswitchinterval(1e-6)
    try:
        ts = [threading.Thread(target=one, args=(i,)) for i in range(8)]
        [t.start() for t in ts]
        [t.join() for t in ts]
    finally:
        sys.setswitchinterval(was)
        tgfiles.take(CHAT)
    assert errors == []


def test_a_long_run_of_forwarded_ones_is_handed_over_whole(bot, tmp_path):
    """The cap on waiting files dropped the oldest, though each had been promised to the next message."""
    pics = [tmp_path / f"{i}.png" for i in range(config.UPLOAD_MAX_COUNT + 1)]
    for _ in range(config.UPLOAD_MAX_COUNT + 2):
        bot.voice(**FORWARDED)
    bot.done()
    for p in pics:
        p.write_text("x")
        tgfiles.hold(CHAT, str(p))
    for p in runner.adopt_uploads(uuid.uuid4().hex, tgfiles.take(CHAT)):
        tgfiles.hold(CHAT, p)           # its turn couldn't start (tglive.start): all of it waits again
    bot.text("summarize these")
    bot.done()
    files = bot.runs[-1]["files"]
    assert sum(f.endswith(".txt") for f in files) == config.UPLOAD_MAX_COUNT + 2
    assert [f.rsplit("-", 1)[-1] for f in files if f.endswith(".png")] == [p.name for p in pics[1:]]    # files keep their cap


def test_a_turn_never_gets_more_files_than_a_paired_machine_takes(monkeypatch, tmp_path):
    """The other machine refuses the whole turn past its cap (dashboard/server.py), so the words go in the prompt."""
    monkeypatch.setattr(config, "UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setattr(telegram, "send", lambda *a, **k: None)
    monkeypatch.setattr(tglive.chat_images, "mode", lambda: "files")
    got = []
    monkeypatch.setattr(runner, "start_streaming_job", lambda chat, prompt, paths, **k: got.append((prompt, paths)))
    s = store.create_session(CHAT, "/tgvoice-many")
    tgfiles.take(CHAT)
    for i in range(config.UPLOAD_MAX_COUNT):
        (tmp_path / f"{i}.png").write_text("x")
        tgfiles.hold(CHAT, str(tmp_path / f"{i}.png"))
    for i in range(3):
        tgfiles.hold(CHAT, tgfiles.save_text(f"voice-{i}.txt", f"words {i}"))
    odd = tgfiles.save_text("voice-3.txt", "")
    with open(odd, "wb") as f:
        f.write(b"caf\xe9")             # a document of yours with that name, in another encoding
    tgfiles.hold(CHAT, odd)
    for _ in range(2):                  # nothing starts, so all of it waits, and is there the second time
        assert tglive.start(CHAT, s, "/sum these", tgfiles.take(CHAT)) is False
    for prompt, paths in got:
        assert prompt == "/sum these\n\nwords 0\n\nwords 1\n\nwords 2\n\ncaf\ufffd"
        assert len(paths) == config.UPLOAD_MAX_COUNT and all(p.endswith(".png") for p in paths)
    assert len(got) == 2 and len(tgfiles.take(CHAT)) == config.UPLOAD_MAX_COUNT + 4


def test_a_forwarded_ones_caption_waits_when_its_sound_cant_be_had(bot, monkeypatch):
    d.set_key(None)
    monkeypatch.setattr(tgfiles, "save", lambda info: (_ for _ in ()).throw(ValueError("Couldn't download it.")))
    bot.voice(caption="from Sam", **FORWARDED)
    bot.done()
    [words] = tgfiles.take(CHAT)
    assert "from Sam" in open(words, encoding="utf-8").read() and "caption goes with your next message" in bot.said[-1]


def test_a_forwarded_one_answers_nothing_and_waits_for_no_turn(bot, fake, monkeypatch):  # noqa: F811
    d.save({"voice_questions": True}, confirm=["voice_questions"])
    monkeypatch.setattr(tgask, "peek", lambda *a: ("question", "s1"))
    monkeypatch.setattr(tgask, "reply", lambda *a: pytest.fail("somebody else's words answered"))
    bot.busy = True
    bot.voice(reply_to_message={"message_id": 50}, **FORWARDED)
    bot.done()
    assert bot.runs == [] and "Hello there." in bot.said[-1] and not tgvoice._answers


def test_a_forwarded_one_that_cant_be_written_out_is_kept_as_sound(bot, fake, tmp_path):  # noqa: F811
    d.set_key(None)
    bot.voice(caption="do this", **FORWARDED)
    bot.done()
    assert bot.runs == [] and any("Not written out" in s for s in bot.said)
    assert sorted(n.endswith(".txt") for n in kept(tmp_path)) == [False, True]      # the sound, and its caption
    d.save({"telegram": False})
    bot.voice(caption="do this", **FORWARDED)
    for _ in range(300):
        if len(kept(tmp_path)) == 4:
            break
        time.sleep(0.01)
    assert bot.runs == [] and len(kept(tmp_path)) == 4


# --- the way it goes ---------------------------------------------------------------------

def test_a_voice_message_is_written_out_shown_and_run(bot, fake, tmp_path):  # noqa: F811
    fake.says = ["Uh, fix the login page."]
    bot.voice()
    bot.done()
    assert bot.said == ["🎙 Heard:\nFix the login page."] and bot.prompts == ["Fix the login page."]
    r = bot.runs[0]
    assert (r["chat"], r["msg_id"], r["thread"], r["files"]) == (CHAT, 1, None, [])
    assert "Writing out" in next(p["text"] for m, p in bot.tg.calls if m == "sendMessage")      # said while it works
    [sent] = fake.batches
    # the file as it came, in the batch model, with the settings of the message box
    assert bot.tg.sound in sent and b"\r\n\r\nother\r\n" in sent and b"scribe_v3\r\n" in sent and b"no_verbatim" in sent
    assert not any("single-use" in a[0] for a in fake.asked)
    assert 4 < d.usage()["today"]["seconds"] < 4.4 and d.usage()["today"]["held"] == 0
    assert kept(tmp_path) == []


def test_the_length_elevenlabs_says_counts(bot, fake):  # noqa: F811
    fake.length = 3.5
    bot.voice()
    assert bot.done() and d.usage()["today"]["seconds"] == 3.5


def test_a_caption_and_a_waiting_file_go_with_it(bot, tmp_path):
    p = tmp_path / "shot.png"
    p.write_text("x")
    tgfiles.hold(CHAT, str(p))
    bot.voice(caption="About this:")
    bot.done()
    assert bot.prompts == ["About this:\n\nHello there."] and bot.runs[0]["files"] == [str(p)]


def test_a_topic_runs_in_its_session(bot):
    bot.voice(message_thread_id=77, is_topic_message=True)
    bot.done()
    assert bot.runs[0]["sid"] == store.session_by_thread(CHAT, 77)["id"] and bot.runs[0]["thread"] == 77
    assert all(p.get("message_thread_id") == "77" for m, p in bot.tg.calls if m == "sendMessage")


def test_clean_up_runs_the_text_it_shows_and_falls_back_to_the_words(bot, fake):  # noqa: F811
    d.save({"clean_up": True})
    fake.says, fake.edits = ["Fix the, the login page."], {"Fix the, the login page.": "Fix the login page."}
    bot.voice()
    bot.done()
    assert bot.said[-1] == "🎙 Heard:\nFix the login page." and bot.prompts == ["Fix the login page."]
    for how in ("error", "refuse", "none"):
        fake.fail = {"edit": how}
        bot.voice()
        bot.done()
        assert bot.said[-1] == "🎙 Heard:\nFix the, the login page." and bot.prompts[-1] == "Fix the, the login page."


def test_only_voice_not_audio_or_video(bot, fake, monkeypatch):  # noqa: F811
    got = []
    monkeypatch.setattr(dispatch, "_on_file", lambda chat, sent, caption, **k: got.append(sent["name"]))
    for kind in ("audio", "video", "video_note", "document"):
        dispatch.on_message({"chat": {"id": CHAT}, "from": {"id": CHAT}, "message_id": 9, kind: {"file_id": "F", "duration": 3}})
    assert len(got) == 4 and not fake.asked and not bot.runs


# --- order, twice, who -------------------------------------------------------------------------

def test_typed_after_it_waits_its_turn_and_the_poll_thread_doesnt(bot, tmp_path):
    bot.tg.gate = threading.Event()
    bot.voice()                                 # returns with the download still held up
    p = tmp_path / "later.png"
    p.write_text("x")
    tgfiles.hold(CHAT, str(p))
    bot.text("and then the tests")
    bot.text("/new")                            # a command waits for nothing, and doesn't take the voice along
    bot.text("something else")
    assert bot.prompts == ["something else"]
    bot.tg.gate.set()
    bot.done()
    assert bot.prompts == ["something else", "Hello there.", "and then the tests"]
    other, voice, typed = bot.runs
    assert voice["sid"] == typed["sid"] != other["sid"]
    assert voice["files"] == [] and typed["files"] == [str(p)]
    bot.text("at once")
    assert bot.prompts[-1] == "at once"


def test_one_that_fails_doesnt_hold_up_the_next(bot, monkeypatch, capfd):
    bot.tg.gate = threading.Event()
    monkeypatch.setattr(tgfiles, "read", lambda sent: bot.tg.gate.wait(5) and {}[f"{TOKEN}"])
    bot.voice()
    bot.text("typed")
    bot.tg.gate.set()
    bot.done()
    assert bot.prompts == ["typed"] and "went wrong" in bot.said[-1] and "KeyError" in capfd.readouterr().err
    assert d.usage()["today"]["held"] == 0


def test_delivered_twice_runs_and_bills_once(bot, fake):  # noqa: F811
    bot.tg.gate = threading.Event()
    msg = bot.voice()
    dispatch.on_message(msg)                    # while it is on its way
    bot.tg.gate.set()
    bot.done()
    dispatch.on_message(msg)                    # and after
    tgvoice._mine.clear()                       # also by a bridge that started since
    dispatch.on_message(msg)
    bot.done()
    assert len(bot.runs) == len(fake.batches) == 1 and len(bot.said) == 1


def test_one_a_restart_cut_off_is_said_not_run(bot, fake):  # noqa: F811
    bot.n = 1
    assert tgvoice._take(CHAT, 2) == "new"
    tgvoice._mine.clear()
    msg = bot.voice()
    assert msg["message_id"] == 2 and "restart cut off" in bot.said[-1]
    dispatch.on_message(msg)
    assert len(bot.said) == 1 and not bot.runs and not fake.asked and not bot.tg.downloads


def test_a_chat_that_isnt_allowed_gets_nothing(bot, fake):  # noqa: F811
    bot.voice(chat={"id": 666, "type": "private"}, **{"from": {"id": 666}})
    bot.done()
    assert bot.tg.calls == [] and not bot.tg.downloads and not fake.asked and not bot.runs


def test_what_a_typed_prompt_couldnt_do_costs_nothing(bot, fake, monkeypatch):  # noqa: F811
    bot.busy = True
    bot.voice()
    bot.done()
    assert "Still working" in bot.said[-1] and "voice message again" in bot.said[-1]
    monkeypatch.setattr(tglive, "blocked", lambda s: tglive.AGENT)
    bot.voice()
    bot.done()
    assert bot.said[-1] == tglive.AGENT
    assert not bot.tg.downloads and not fake.asked and not bot.runs and d.usage()["month"]["seconds"] == 0


def test_a_turn_that_only_waits_on_background_work_isnt_busy(monkeypatch):
    s = store.create_session(CHAT, "/p")
    job = type("J", (), {"waits": True, "bg_waiting": lambda self: self.waits})()
    monkeypatch.setattr(state, "is_running", lambda sid: True)
    monkeypatch.setattr(runner, "_latest_jobs", lambda: {s["id"]: job})
    assert tglive.blocked(s) == ""
    job.waits = False
    assert tglive.blocked(s) == tglive.BUSY


# --- only ever a prompt --------------------------------------------------------------------------

@pytest.mark.parametrize("said, prompt", [("/stop", "stop"), ("/new", "new"), ("/clear the cache", "clear the cache"),
                                          ("Slash stop.", "Slash stop.")])
def test_a_spoken_command_is_words(bot, fake, monkeypatch, said, prompt):  # noqa: F811
    monkeypatch.setattr(dispatch, "help_text", lambda: pytest.fail("a command ran"))
    before = len(store.list_sessions(CHAT, state.project_key(CHAT), max_age_secs=None))
    fake.says = [said]
    bot.voice()
    bot.done()
    assert bot.prompts == [prompt] and bot.said == [f"🎙 Heard:\n{prompt}"]
    assert len(store.list_sessions(CHAT, state.project_key(CHAT), max_age_secs=None)) == before + 1  # the prompt's own


class Job:
    def __init__(self, *kinds):
        self._lock = threading.Lock()
        self.pending = [{"request_id": k, "kind": k} for k in kinds]
        self.got = []

    def respond(self, rid, **kw):
        self.got.append((rid, kw))
        self.pending = [p for p in self.pending if p["request_id"] != rid]
        return True


def ask(monkeypatch, kind, mid=41):
    """A held ask with its ping in the chat."""
    job, tok, sid = Job(kind), uuid.uuid4().hex[:10], store.create_session(CHAT, "/p")["id"]
    monkeypatch.setattr(runner, "get_job", lambda jid: job)
    monkeypatch.setattr("bridge.butler.user_spoke", lambda *a: None)
    tgask._asks[tok] = {"chat": CHAT, "sid": sid, "job": "j", "rid": kind, "kind": kind, "header": "Which?",
                        "options": ["Allow", "Deny"] if kind == "permission" else ["a", "b"], "html": "ask"}
    tgask._msgs[(CHAT, mid)] = tok
    return job


REPLY = {"reply_to_message": {"message_id": 41, "from": {"is_bot": True}}}


def test_a_permission_is_never_answered_by_voice(bot, fake, monkeypatch):  # noqa: F811
    d.save({"voice_questions": True, "voice_permissions": True}, ["voice_questions", "voice_permissions"])
    job = ask(monkeypatch, "permission")
    fake.says = ["Allow."]
    bot.voice(**REPLY)
    bot.done()
    assert "can't give or refuse permission" in bot.said[-1]
    assert not job.got and job.pending and not bot.runs and not bot.tg.downloads and not fake.asked


def buttons(bot):
    return next([b["callback_data"] for b in json.loads(p["reply_markup"])["inline_keyboard"][0]]
                for m, p in reversed(bot.tg.calls) if m == "editMessageText" and p.get("reply_markup"))


def tap(data, who=CHAT, chat=CHAT):
    tgvoice.on_tap({"id": "c", "from": {"id": who}}, chat, 101, data)


def test_a_question_needs_the_switch_and_then_a_tap(bot, fake, monkeypatch):  # noqa: F811
    job = ask(monkeypatch, "question")
    bot.voice(**REPLY)
    assert "by voice is off" in bot.said[-1] and not fake.asked
    d.save({"voice_questions": True, "clean_up": True}, ["voice_questions"])
    fake.says = ["The second one."]
    bot.busy = True                             # its session is, by nature
    bot.voice(**REPLY)
    bot.done()
    assert "The second one." in bot.said[-1] and "Send this" in bot.said[-1] and not job.got
    assert b"transcript_edit" not in fake.batches[-1]               # an edit is never for a card
    yes, no = buttons(bot)
    tap(yes, who=666)
    tap(yes, chat=777)
    assert not job.got
    tap(yes)
    assert job.got == [("question", {"answers": [{"header": "Which?", "labels": [], "notes": "The second one."}]})]
    tap(yes)
    assert len(job.got) == 1 and not bot.runs
    bot.voice(**REPLY)                          # answered already: not even listened to
    assert "already answered" in bot.said[-1] and len(fake.batches) == 1


@pytest.mark.parametrize("change", ["no", "off", "answered"])
def test_a_heard_answer_that_isnt_sent(bot, monkeypatch, change):
    d.save({"voice_questions": True}, ["voice_questions"])
    job = ask(monkeypatch, "question")
    bot.voice(**REPLY)
    bot.done()
    yes, no = buttons(bot)
    if change == "off":
        d.save({"voice_questions": False})
    if change == "answered":
        job.pending = []
    tap(no if change == "no" else yes)
    assert not job.got and not bot.runs


def test_a_rivendell_question_takes_words_or_a_tap(bot, fake, monkeypatch):  # noqa: F811
    monkeypatch.setattr(config, "DASH_CHAT_ID", CHAT)
    monkeypatch.setattr(integrations, "installed", lambda which: True)
    monkeypatch.setitem(rivendell._ask_msgs, 41, "t")
    d.save({"voice_questions": True}, ["voice_questions"])
    bot.voice(**REPLY)
    assert "can't answer this question" in bot.said[-1] and not fake.asked and not bot.runs


# --- when it can't ---------------------------------------------------------------------------------

@pytest.mark.parametrize("how, words", [
    (lambda: d.save({"telegram": False}), "voice messages are off"),
    (lambda: d.save({"enabled": False}), "voice input is off"),
    (lambda: d.set_key(None), "Add your ElevenLabs API key"),
    (lambda: d.save({"max_seconds": 10}), "0:20 long, and one recording can be 0:10"),
    (lambda: (d.save({"daily_minutes": 1}), d._hold("batch", False, {**d.settings(), "max_seconds": 50})), "only 0:10 of today's"),
    (lambda: (d.save({"daily_minutes": 1}), d._hold("batch", False, d.settings())), "used your 1 minute of voice input for today"),
    (lambda: (d.save({"monthly_minutes": 1}), d._hold("batch", False, d.settings())), "for this month"),
])
def test_a_setting_that_says_no_keeps_the_file_as_before(bot, fake, tmp_path, how, words):  # noqa: F811
    how()
    before = d.usage()["month"]["seconds"]
    bot.voice(20)
    for _ in range(300):
        if kept(tmp_path) and "📎" in bot.said[-1]:
            break
        time.sleep(0.01)
    bot.done()
    assert words in " ".join(bot.said) and "goes with your next message" in bot.said[-1]
    assert not fake.asked and not bot.runs and d.usage()["month"]["seconds"] == before
    bot.text("what did I say?")
    assert [os.path.basename(p) for p in bot.runs[0]["files"]] == ["voice-1.ogg"]


def test_at_a_cap_its_caption_still_runs_with_the_file(bot, fake):  # noqa: F811
    d.save({"max_seconds": 10})
    bot.voice(20, caption="listen to this")
    bot.done()
    assert bot.prompts == ["listen to this"] and bot.runs[0]["files"][0].endswith("voice-1.ogg") and not fake.asked


def test_on_by_default():
    assert d.DEFAULTS["telegram"] is True


@pytest.mark.parametrize("fail, words", [
    ({"batch": "bad_key"}, "doesn't accept this key"), ({"batch": "no_credit"}, "no ElevenLabs credit"),
    ({"batch": "busy"}, "Try again in a moment"), ({"batch": "odd"}, "refused this"), ({"batch": "hang_up"}, "connection to ElevenLabs broke"),
])
def test_a_fault_is_said_plainly_and_starts_nothing(bot, fake, tmp_path, fail, words):  # noqa: F811
    p = tmp_path / "shot.png"
    p.write_text("x")
    tgfiles.hold(CHAT, str(p))
    fake.fail = fail
    bot.voice()
    bot.done()
    [said] = bot.said
    assert words in said and "Nothing was started" in said and "exploded" not in said
    assert not bot.runs and kept(tmp_path) == [] and d.usage()["today"]["held"] == 0
    assert (d.usage()["today"]["seconds"] > 0) is (fail["batch"] == "hang_up")          # it may have been billed
    assert tgfiles.take(CHAT) == [str(p)]       # still waiting for the next message


def test_no_network_no_download_and_nothing_heard(bot, fake, monkeypatch):  # noqa: F811
    fake.says = ["Um."]
    bot.voice()
    bot.done()
    assert "heard no words" in bot.said[-1]
    bot.tg.refuse = {"download"}
    bot.voice()
    bot.done()
    assert "Couldn't get the voice message from Telegram" in bot.said[-1] and "404" not in bot.said[-1]
    bot.tg.refuse = set()
    monkeypatch.setattr(config, "ELEVENLABS_API", "http://127.0.0.1:9")
    bot.voice()
    bot.done()
    assert "Couldn't reach ElevenLabs" in bot.said[-1]
    assert not bot.runs and d.usage()["today"]["held"] == 0


def test_a_long_text_or_a_refused_edit_is_still_shown_whole(bot, fake):  # noqa: F811
    fake.says = ["word " * 1500 + "end."]
    bot.voice()
    bot.done()
    assert len(bot.said) >= 3 and bot.said[-1].endswith("end.") and bot.prompts[0].endswith("end.")
    fake.says, bot.tg.refuse = ["Short."], {"editMessageText"}
    bot.voice()
    bot.done()
    assert bot.said[-1] == "🎙 Heard:\nShort."


# --- length ---------------------------------------------------------------------------------------------

def test_the_length_is_read_from_the_file():
    assert d.ogg_seconds(ogg(4.25)) == 4.25
    assert d.ogg_seconds(ogg(4) + ogg(900, serial=8)) == 4.0        # another stream in it isn't this one's end
    for bad in (b"", b"ID3 not ogg", ogg(4)[:-2], ogg(4)[:20], b"OggS" + b"\0" * 40):
        assert d.ogg_seconds(bad) is None


def test_a_file_longer_than_it_says_isnt_sent(bot, fake):  # noqa: F811
    bot.tg.sound = ogg(600)
    bot.voice(4)
    bot.done()
    assert "longer than it was allowed" in bot.said[0] and not fake.batches and not bot.runs
    assert d.usage()["today"]["seconds"] == 0


def test_one_with_no_length_to_read_counts_as_told(bot, fake):  # noqa: F811
    bot.tg.sound = b"ID3 an mp3"
    bot.voice(6)
    bot.done()
    assert bot.prompts == ["Hello there."] and d.usage()["today"]["seconds"] == 6
    assert b"application/octet-stream" in fake.batches[0]


# --- whose key ---------------------------------------------------------------------------------------------

def here(monkeypatch, sid):
    monkeypatch.setattr(dispatch, "_session_for", lambda chat, thread: store.get_session(sid))


def test_a_chat_on_a_node_pays_with_that_nodes_key(bot, arda, fake, monkeypatch):  # noqa: F811
    _join(arda, "lan", manage=True)
    here(monkeypatch, node_chat(arda.id))
    bot.voice()
    bot.done()
    assert bot.said == ["🎙 Heard:\nFrom Arda, here."] and bot.prompts == ["From Arda, here."]
    assert not fake.asked and bot.tg.sound in arda.el.batches[0] and d.usage()["today"]["seconds"] == 0
    assert 4 < used(arda)["seconds"] < 4.4 and used(arda)["held"] == 0
    # its cap says no: named, not paid here, and the file is kept
    arda.py("save({'max_seconds': 10})")
    bot.voice(20)
    bot.done()
    assert "Arda" in bot.said[1] and "📎" in bot.said[2] and not fake.asked
    arda.py("save({'max_seconds': 300, 'daily_minutes': 1})")
    arda.py("_hold('batch', False, {'monthly_minutes': None, 'daily_minutes': 1, 'max_seconds': 40})")
    bot.voice(30)
    bot.done()
    assert "Arda has only 0:15 of voice input left for today" in bot.said[3] and not fake.asked


def test_a_node_without_a_key_or_too_old_uses_this_machines(bot, arda, fake, monkeypatch):  # noqa: F811
    _join(arda, "lan", manage=True)
    here(monkeypatch, node_chat(arda.id))
    arda.py("set_key(None)")
    bot.voice()
    bot.done()
    assert bot.prompts == ["Hello there."] and bot.said == ["🎙 Heard:\nHello there."]
    from bridge import dictation_node as dn
    monkeypatch.setattr(dn, "_ask", lambda *a, **k: (200, {"lends": True, "key_set": True, "settings": {"enabled": True}}))
    bot.voice()
    bot.done()
    assert "older Mystical" in bot.said[-1] and len(fake.batches) == 2 and not arda.el.batches


def test_the_node_takes_the_length_only_as_a_number(arda, fake):  # noqa: F811
    from bridge import dictation_node as dn
    _join(arda, "lan", manage=True)
    for bad in ("5", True, -1, [3]):
        assert dn._ask(arda.id, "POST", "start", {"seconds": bad})[0] == 400
    assert node_trust.remote(arda.id) and used(arda)["held"] == 0
