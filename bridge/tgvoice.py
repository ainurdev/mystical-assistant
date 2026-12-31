"""A voice message to the bot, as a prompt: written out on ElevenLabs, shown, then run like typed
text. Teammates talk to the bot; a voice message used to be a file that waited for words.

Only Telegram's `voice`. Music, videos and round video messages stay files (bridge/tgfiles.py).

**Whose key, caps and switches.** bridge/dictation_node.py decides, as for the message box: the key and
limits of the machine the chat runs on, else this one's. Whether voice messages are taken at all
(`telegram`, on by default) is set on the machine that runs the bot. The message box's Auto-send
switch has no say: sending a voice message is the send. There is one path to ElevenLabs,
dictation.py, always batch.

**What comes first.** The checks a typed message gets (dispatch.on_message made them), then whether the
chat could run it at all, then the caps, on the length Telegram states. Only then is anything
downloaded, and only after that is anything spent.

**Order.** The poll thread never waits for a transcription: each chat session has a line here, a thread
that lives as long as something is in it, and what is typed meanwhile for that session queues behind
(after()). The session and the files waiting for it are picked when the message arrives, not when its
words are there: /new or a photo sent a second later belongs to what comes after.

**Twice.** Telegram gives an update again when a restart kept its receipt from going out, so what was
taken is written down (store's tg_voice): a second one runs and costs nothing. One that a restart cut
off half-way is said to be, since nobody else will.

**Spoken words are a prompt and nothing else.** They never pass dispatch's commands, and a leading slash
goes, or Claude Code would run it as one of its own. A reply to an approval is refused unheard. A reply
to a question needs "Use voice to answer questions" and then a tap on what was heard: a voice can be
anyone's, a tap here is checked. A question of a Rivendell run takes typed or tapped answers only.

**A forwarded one is somebody else's words**, so it starts nothing and answers nothing, not even as a reply.
It is written out as it was said (no paid edit), shown, and waits as a text file for your next message,
like any file sent without words. The name of who said it isn't kept.

**When it can't be written out**, nothing starts from it. Where that is a setting's doing (off, no key, a
limit) the voice message is kept as a file, as it was before this; a fault says so and the message is
still there in Telegram to send again.

No sound is kept after it was written out: it is downloaded to memory and never saved. The words stay
where any prompt's do, in the chat; a forwarded one's also in its text file, with the other uploads.

shortcut: a node that goes away between letting a recording in and its end keeps that time held until
the month is over, as with a crashed tab (dictation.py); tell it again later if that is ever seen.
"""

import os
import sys
import threading
import time
import uuid
from collections import deque
from contextlib import closing

from bridge import config, dictation, dictation_node, integrations, state, store, telegram, tgask, tgfiles, tglive

KEEP = ("off", "no_key", "limit", "too_long")     # a setting said no: the sound stays, as a file
TYPE_IT = "Type your answer as a reply to that message, or tap a button on it."

_lines: "dict[str, deque]" = {}         # session id -> what waits for its turn; here while its thread runs
_mine: "set[tuple[int, int]]" = set()   # taken by this process and not done yet
_forwards: "dict[str, str]" = {}        # file made of a forwarded one -> the session it was sent in
_answers: "dict[str, dict]" = {}        # button token -> an answer heard, waiting for its tap
_lock = threading.Lock()


# --- the line ----------------------------------------------------------------------------

def after(session_id: str, fn, open_it: bool = False) -> bool:
    """Run `fn` once what waits for this session is done. False, and nothing done, when nothing
    waits; `open_it` starts a line then."""
    with _lock:
        if session_id in _lines:
            _lines[session_id].append(fn)
            return True
        if not open_it:
            return False
        _lines[session_id] = deque([fn])
    threading.Thread(target=_drain, args=(session_id,), name="tgvoice", daemon=True).start()
    return True


def forwarded(chat_id: int, session_id: str) -> "list[str]":
    """What forwarded messages left waiting while something stood in this session's line behind them:
    it was sent after them, so it is its. Other files that came meanwhile are for the next message.
    shortcut: a /new sent before the text is there opens another line, so what follows goes without
    it and the text waits for the message after; line up by chat if that is ever missed."""
    with _lock:
        its = {p for p, s in _forwards.items() if s == session_id}
    return tgfiles.take(chat_id, only=its)


def _wait(v: dict, path: str) -> int:
    with _lock:
        for p in [p for p in _forwards if not os.path.exists(p)]:
            del _forwards[p]                    # its turn took it, or it aged out
        _forwards[path] = v["session"]["id"]
    return tgfiles.hold(v["chat"], path)


def _caption_file(msg_id: int, caption: str) -> str:
    return tgfiles.save_text(f"voice-{msg_id}-caption.txt", f"The caption of a forwarded voice message:\n\n{caption}")


def _drain(session_id: str) -> None:
    while True:
        with _lock:
            line = _lines[session_id]
            if not line:
                del _lines[session_id]
                return
            fn = line.popleft()
        try:
            fn()
        except Exception as e:  # noqa: BLE001 - the next in line still gets its turn
            print(f"[tgvoice] {type(e).__name__}", file=sys.stderr)     # its text could hold an address or words


# --- once --------------------------------------------------------------------------------

def _take(chat_id: int, msg_id: int) -> str:
    """"new", "again", or "cut": taken before a restart that ended it."""
    with _lock:
        if (chat_id, msg_id) in _mine:
            return "again"
        with closing(store._connect()) as c:             # noqa: SLF001 - its table is in store's schema
            c.execute("DELETE FROM tg_voice WHERE at<?", (time.time() - 3 * 86400,))   # Telegram keeps updates a day
            new = c.execute("INSERT OR IGNORE INTO tg_voice(chat, msg, at) VALUES(?,?,?)", (chat_id, msg_id, time.time())).rowcount
            done = c.execute("SELECT done FROM tg_voice WHERE chat=? AND msg=?", (chat_id, msg_id)).fetchone()["done"]
        if new:
            _mine.add((chat_id, msg_id))
    return "new" if new else "again" if done else "cut"


def _done(chat_id: int, msg_id: int) -> None:
    with closing(store._connect()) as c:                 # noqa: SLF001
        c.execute("UPDATE tg_voice SET done=1 WHERE chat=? AND msg=?", (chat_id, msg_id))
    with _lock:
        _mine.discard((chat_id, msg_id))


# --- a voice message ------------------------------------------------------------------------

def on_voice(msg: dict, sent: dict, thread: "int | None") -> None:
    """On the poll thread, for a chat that is allowed here: only looks and lines it up."""
    from bridge import dispatch
    chat_id, msg_id = msg["chat"]["id"], msg.get("message_id") or 0
    forwarded = any(msg.get(k) for k in ("forward_origin", "forward_date", "via_bot"))
    caption = (msg.get("caption") or "").strip()
    s = dictation.settings()
    if not (s["enabled"] and s["telegram"]):
        what = "voice messages are" if s["enabled"] else "voice input is"
        telegram.send(chat_id, f"🎙 Not written out: {what} off in Settings ▸ Voice on the dashboard.", thread=thread)
        if forwarded and caption:
            tgfiles.hold(chat_id, _caption_file(msg_id, caption))
        dispatch._on_file(chat_id, sent, "" if forwarded else caption, thread=thread, msg_id=msg_id)     # noqa: SLF001
        return
    why = tgfiles.too_big(sent)
    if why:
        telegram.send(chat_id, why, thread=thread)
        return
    kind, sid, asked = (None, None, 0) if forwarded else _asked(chat_id, msg)
    if kind:
        no = _no_answer(kind)
        if no:
            telegram.send(chat_id, no, thread=thread)
            return
    took = _take(chat_id, msg_id) if msg_id else "new"
    if took != "new":
        if took == "cut":
            _done(chat_id, msg_id)
            telegram.send(chat_id, "🎙 A restart cut off your last voice message. If it got no answer, send it again.", thread=thread)
        return
    session = {"id": sid} if kind else dispatch._session_for(chat_id, thread)       # noqa: SLF001
    secs = (msg.get("voice") or {}).get("duration")
    v = {"chat": chat_id, "msg": msg_id, "thread": thread, "sent": sent, "caption": caption, "session": session,
         "seconds": min(secs, 999_999) if type(secs) is int and secs > 0 else 1,
         "asked": asked if kind else 0, "forwarded": forwarded, "files": [] if kind or forwarded else tgfiles.take(chat_id)}
    after(session["id"], lambda: _work(v), open_it=True)


def _asked(chat_id: int, msg: dict) -> "tuple[str | None, str | None, int]":
    """What held ask this replies to, by the checks a typed reply gets: its kind, session and message."""
    from bridge import dispatch
    user, mid = (msg.get("from") or {}).get("id"), (msg.get("reply_to_message") or {}).get("message_id")
    if not mid:
        return None, None, 0
    if user in config.ALLOWED_CHAT_IDS:
        kind, sid = tgask.peek(chat_id, mid)
        if kind:
            return kind, sid, mid
    if dispatch._owner(chat_id, user) and integrations.installed("rivendell"):      # noqa: SLF001
        from bridge import rivendell
        if rivendell.is_ask(mid):
            return "rivendell", None, mid
    return None, None, 0


def _no_answer(kind: str) -> str:
    """Why a voice can't answer this one, or ""."""
    if kind == "gone":
        return "That was already answered, or its turn ended."
    if kind == "rivendell":
        return f"🎙 A voice message can't answer this question. {TYPE_IT}"
    if kind != "question":
        return f"🎙 A voice message can't give or refuse permission. {TYPE_IT}"
    if not dictation.settings()["voice_questions"]:
        return f"🎙 Answering questions by voice is off in Settings ▸ Voice. {TYPE_IT}"
    return ""


def _work(v: dict) -> None:
    """One voice message, on its session's line."""
    chat_id, thread, files = v["chat"], v["thread"], v["files"]
    if state.shutting_down:
        return                                  # not marked done: given again, it says it was cut off
    shown = None
    try:
        if not v["asked"] and not v["forwarded"]:
            files += forwarded(chat_id, v["session"]["id"])
            why = tglive.blocked(store.get_session(v["session"]["id"]) or v["session"])
            if why:
                telegram.send(chat_id, f"{why} Then send your voice message again." if why == tglive.BUSY else why, thread=thread)
                return
        shown = telegram.send(chat_id, "🎙 Writing out your voice message…", silent=True, thread=thread)
        try:
            text, note = _hear(v)
        except dictation.DictationError as e:
            if e.code in KEEP and not v["asked"]:
                _show(v, shown, f"🎙 Not written out. {e}")
                if v["forwarded"]:
                    _keep_forwarded(v)
                    return
                held, files = files, []
                from bridge import dispatch
                dispatch._take_file(chat_id, v["sent"], v["caption"], thread=thread, msg_id=v["msg"],       # noqa: SLF001
                                    session=v["session"], files=held)
            else:
                _show(v, shown, f"⚠️ {e} " + (TYPE_IT if v["asked"] else "Nothing was started. Send the voice message again, or type it."))
            return
        if not text:
            kept = v["forwarded"] and v["caption"]
            if kept:
                _wait(v, _caption_file(v["msg"], v["caption"]))
            _show(v, shown, "🎙 I heard no words in that voice message, so nothing was started."
                  + (" Its caption goes with your next message." if kept else ""))
            return
        if v["asked"]:
            _offer(v, shown, text, note)
            return
        if v["forwarded"]:
            path = tgfiles.save_text(f"voice-{v['msg']}.txt", "\n\n".join(
                p for p in ("A voice message somebody else recorded, forwarded and written out:", text,
                            v["caption"] and f"Its caption: {v['caption']}") if p))
            _wait(v, path)
            _show(v, shown, f"🎙 Forwarded, so nothing was started. It says:\n{text}{note}\n\nThe text goes with your next message, "
                            f"if you send it within {tgfiles.HOLD_SECS // 60} minutes.")
            return
        _show(v, shown, f"🎙 Heard:\n{text}{note}")
        session = store.get_session(v["session"]["id"])
        if not session:
            telegram.send(chat_id, "That chat was deleted meanwhile, so nothing was started.", thread=thread)
            return
        from bridge import dispatch
        given, files = files, []
        dispatch._start(chat_id, session, "\n\n".join(p for p in (v["caption"], text) if p), given,     # noqa: SLF001
                        thread=thread, msg_id=v["msg"])
    except Exception:
        _show(v, shown, "⚠️ Something went wrong with that voice message. Look in this chat for an answer before you send it again.")
        raise
    finally:
        for p in files:
            tgfiles.hold(chat_id, p)            # they wait for the next message instead
        if v["msg"]:
            _done(chat_id, v["msg"])


def _keep_forwarded(v: dict) -> None:
    """A setting said no: its sound waits for the next message, and so does its caption."""
    try:
        path = tgfiles.save(v["sent"])
    except ValueError as e:
        if v["caption"]:
            _wait(v, _caption_file(v["msg"], v["caption"]))
        telegram.send(v["chat"], str(e) + (" Its caption goes with your next message." if v["caption"] else ""), thread=v["thread"])
        return
    n = _wait(v, path)
    if v["caption"]:
        n = _wait(v, _caption_file(v["msg"], v["caption"]))
    telegram.send(v["chat"], f"📎 Got {os.path.basename(path)}. " + ("It goes" if n == 1 else f"These {n} files go")
                  + " with your next message.", thread=v["thread"])


def _hear(v: dict) -> "tuple[str, str]":
    """Its words as they will be sent, and a line on whose key when that isn't the expected one."""
    r = dictation_node.start(v["session"]["id"], True, not (v["asked"] or v["forwarded"]), need=v["seconds"])
    ok = False
    try:
        try:
            sound = tgfiles.read(v["sent"])
        except ValueError:
            raise dictation.DictationError("telegram", "Couldn't get the voice message from Telegram.", 502) from None
        got = dictation_node.transcribe(r["id"], sound, True, encoded=True)
        ok = True
    finally:
        if not ok:
            try:
                dictation_node.finish(r["id"], 0)       # lets go of the time it held
            except dictation.DictationError:
                pass
    text = str(got.get("edited") or got.get("text") or "").strip()
    # A caption goes first; without one a spoken "/clear" would be a command to Claude Code.
    return text.lstrip("/ ").strip(), f"\n\n({r['note']})" if r.get("note") else ""


def _show(v: dict, shown, text: str, kb: "dict | None" = None) -> None:
    """The "Writing out" line turned into what came of it; a message of its own when that can't be."""
    mid = shown.get("message_id") if isinstance(shown, dict) else None
    if mid and len(text) <= config.TG_MAX and telegram.edit(v["chat"], mid, text, kb):
        return
    telegram.send(v["chat"], text, kb, markdown=False, thread=v["thread"])


# --- an answer to a question, by voice and a tap ---------------------------------------------

def _offer(v: dict, shown, text: str, note: str) -> None:
    token = uuid.uuid4().hex[:10]
    with _lock:
        while len(_answers) >= 100:             # never tapped: the oldest goes
            _answers.pop(next(iter(_answers)))
        _answers[token] = {"chat": v["chat"], "asked": v["asked"], "text": text}
    _show(v, shown, f"🎙 Heard:\n{text}{note}\n\nSend this as your answer?", {"inline_keyboard": [[
        {"text": "✓ Send it", "callback_data": f"tv:{token}:y", "style": "success"},
        {"text": "✕ Don't", "callback_data": f"tv:{token}:n"}]]})


def on_tap(cb: dict, chat_id: int, msg_id: int, data: str) -> None:
    parts = data.split(":")
    if len(parts) != 3 or (cb.get("from") or {}).get("id") not in config.ALLOWED_CHAT_IDS:
        telegram.answer_cb(cb["id"])
        return
    with _lock:
        a = _answers.get(parts[1])
        if a and a["chat"] == chat_id:
            del _answers[parts[1]]
        else:
            a = None
    if not a:
        telegram.answer_cb(cb["id"], "Already answered.")
        telegram.edit_markup(chat_id, msg_id, None)
        return
    heard = f"🎙 Heard:\n{a['text']}\n\n"
    if parts[2] != "y":
        telegram.answer_cb(cb["id"], "Not sent.")
        telegram.edit(chat_id, msg_id, f"{heard}Not sent. The question still waits.")
        return
    # Looked at again: it may have been answered, or the switch turned off, since it was heard.
    no = _no_answer(tgask.peek(chat_id, a["asked"])[0] or "gone")
    said, ask = (None, None) if no else tgask.reply(chat_id, a["asked"], a["text"])
    telegram.answer_cb(cb["id"], "Answered. The turn goes on." if said else "Not sent.")
    if said:
        html, kb = tgask.answered(ask, said)
        telegram.edit(chat_id, a["asked"], html, kb, html=True)
    telegram.edit(chat_id, msg_id, heard + ("✓ Sent as your answer." if said else no or _no_answer("gone")))
