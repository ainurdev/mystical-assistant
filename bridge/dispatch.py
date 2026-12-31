"""Telegram message and callback dispatch (slash commands + plain-text prompts)."""

import os
import sys
import threading

from bridge import (accounts, config, graphmap, integrations, ladder, limits, notices, profiles,
                    report, state, store, tgask, tgboard, tgfiles, tglive, tgtopics,
                    tgvoice, usage)
from bridge.browser import browser_view, list_dirs, open_browser, rel, within_base
from bridge.devserver import handle_logs, handle_server, server_status
from bridge.telegram import answer_cb, edit, edit_markup, panel_kb, send

HELP = (
    "Claude Code remote bridge.\n\n"
    f"Base path: {config.BASE_PATH}\n\n"
    "Pick a project, then send prompts to work on it.\n\n"
    "/projects — browse and select a project\n"
    "/project — show the active project\n"
    "/app — open the Mini App control panel\n"
    "/new — fresh Claude session for the active project\n"
    "/server [cmd] — start the dev server · /server stop\n"
    "/logs [n] — recent server output\n"
    "/map [query] — project map: summary · /map build · /map <thing>\n"
    "/next — ranked next steps across your recent repos · /next refresh\n"
    "/report — this week per project (time · tokens) · /report last\n"
    "/accounts — Claude logins and their usage · /accounts add\n"
    "/policy — what to do when a chat hits the usage limit\n"
    "/goal <objective> — keep Claude working until it's true · /goal alone clears it\n"
    "/profile [name|none] — show or set this chat's run profile\n"
    "/status — everything at a glance\n"
    "/machine — which of your machines answers here · hand it to another\n"
    "/help — this message\n\n"
    "Send a file or photo too (20 MB max): its caption is the prompt, or it goes "
    "with your next message. A voice message is written out and runs as your prompt; a "
    "forwarded one waits for your next message (it needs an ElevenLabs key: dashboard ▸ Settings ▸ Voice).")


_EXPERIMENTAL_HELP = ("/butler — the project's Butler · /butler new · /butler updates [search]\n"
                      "/agents — this chat's agents · /agents stop|hold|release\n"
                      "/tell <agent> <text> — message one agent in this chat\n"
                      "/work — the project's work list\n")


def help_text() -> str:
    """HELP, with the multi-agent commands while the EXPERIMENTAL switch is on."""
    from bridge import experimental
    if not experimental.enabled():
        return HELP
    return HELP.replace("/status — ", _EXPERIMENTAL_HELP + "/status — ", 1)


def menu() -> "list[tuple[str, str]]":
    """The menu "/" opens (telegram.set_commands): the help's command lines."""
    return [(ln.split()[0][1:], ln.split(" — ", 1)[1]) for ln in help_text().splitlines()
            if ln.startswith("/") and " — " in ln]


def _open_app(chat_id: int):
    if not config.MINIAPP_ENABLE:
        send(chat_id, "Mini App is disabled (set MINIAPP_ENABLE=1 to enable).")
        return
    key = state.project_key(chat_id)
    s = store.latest_session(chat_id, key)
    kb = panel_kb(chat_id, s["id"] if s else None, key)
    if kb:
        send(chat_id, "🛠 Open the control panel:", kb)
    else:
        send(chat_id, "Mini App URL not ready yet — try again in a moment.")


def _handle_map(chat_id: int, arg: str):
    """Runs in a thread — graphify build/explain shell out for seconds."""
    cwd = state.project_dir(chat_id)
    # Switched off or not installed — say so once, before promising a build.
    blocked = graphmap.blocked_reason(cwd)
    if blocked:
        send(chat_id, blocked)
        return
    if arg == "build":
        send(chat_id, "🗺 Learning your project — better and faster responses…")
        ok, msg = graphmap.update(cwd)
        st = graphmap.graph_state(cwd)
        tag = f" (commit {st['built_commit']})" if ok and st["built_commit"] else ""
        send(chat_id, ("✅ " if ok else "⚠️ ") + msg + tag)
        return
    st = graphmap.graph_state(cwd)
    if not st["exists"]:
        send(chat_id, "No project map yet — /map build to create one.")
        return
    if arg:
        send(chat_id, graphmap.explain(cwd, arg))
        return
    stale = " · stale (repo has moved on)" if st["stale"] else ""
    send(chat_id, f"🗺 Map built @{st['built_commit']}{stale}\n\n"
                  f"{graphmap.graph_pack(cwd)}\n\n"
                  "/map <thing> to explain it · /map build to refresh")


_EFFORT_MARK = {"small": "·", "medium": "··", "large": "···"}


def _next_text(board: dict) -> tuple[str, dict | None]:
    items = board["items"][:5]
    if not items:
        return ("Nothing to suggest — no repo with session activity in the last "
                f"{config.NEXTUP_DAYS} days.", None)
    lines = ["🔭 Next up", ""]
    for n, it in enumerate(items, 1):
        lines.append(f"{n}. {it['title']}")
        lines.append(f"   {it['repo']} {_EFFORT_MARK.get(it['effort'], '··')} {it['why']}")
    if not board.get("enabled"):
        lines.append("\nRanking is off — this is the plain heuristic order. "
                     "Switch NEXT-UP BOARD on in the dashboard's AI tab.")
    kb = {"inline_keyboard": [
        [{"text": f"▸ {n}", "callback_data": f"nx:{it['id']}"}
         for n, it in enumerate(items, 1)],
        [{"text": "↻ refresh", "callback_data": "nx:*"}]]}
    return ("\n".join(lines), kb)


def _handle_next(chat_id: int, arg: str):
    """Runs in a thread — a cold board is one read-only agent per changed repo."""
    from bridge import nextup
    board = nextup.board(chat_id)
    if arg == "refresh" or not board["items"]:
        send(chat_id, "🔭 Looking over your recent repos…")
        board = nextup.refresh(chat_id)
    text, kb = _next_text(board)
    send(chat_id, text, kb)


def _next_callback(cb: dict, chat_id: int, msg_id: int, data: str) -> None:
    """▸ N starts the item in its own repo; ↻ recomputes the board."""
    from bridge import nextup
    ref = data.split(":", 1)[1]
    if ref == "*":
        answer_cb(cb["id"], "Refreshing…")
        edit(chat_id, msg_id, "🔭 Looking over your recent repos…")
        text, kb = _next_text(nextup.refresh(chat_id))
        edit(chat_id, msg_id, text, kb)
        return
    item = nextup.item(chat_id, ref)
    if not item:
        answer_cb(cb["id"], "That board is gone — /next again.")
        return
    # The bot runs in the chat's active project, so starting an item moves the
    # chat to its repo — the same switch the project browser's "use" makes.
    state.active[chat_id] = item["cwd"]
    session = store.create_session(chat_id, rel(item["cwd"]), origin="bot",
                                   cwd=item["cwd"],
                                   profile_id=profiles.project_default(rel(item["cwd"])))
    store.set_subject_title(session["id"], item["title"])
    answer_cb(cb["id"], "Starting…")
    edit(chat_id, msg_id, f"▸ {item['title']}\n{rel(item['cwd'])}")
    tglive.start(chat_id, store.get_session(session["id"]) or session, item["prompt"],
                 thread=tgtopics.thread_for(chat_id, session["id"]))


def _call_review_callback(cb: dict, chat_id: int, msg_id: int, data: str) -> None:
    """Investigate, under a laggy call's review: a session that starts from the call's timeline."""
    from bridge import callreview
    case = callreview.take(data.split(":", 1)[1])
    if not case:
        answer_cb(cb["id"], "Already started, or too old.")
        return
    state.active[chat_id] = case["cwd"]      # as in _next_callback: what is typed next goes to this session
    session = store.create_session(chat_id, rel(case["cwd"]), origin="bot", cwd=case["cwd"],
                                   profile_id=profiles.project_default(rel(case["cwd"])))
    store.set_subject_title(session["id"], case["title"])
    answer_cb(cb["id"], "Starting…")
    edit_markup(chat_id, msg_id, None)
    tglive.start(chat_id, store.get_session(session["id"]) or session, case["prompt"],
                 thread=tgtopics.thread_for(chat_id, session["id"]))


def _rivendell_callback(cb: dict, chat_id: int, msg_id: int, data: str) -> None:
    """Approve/Dismiss a queued Rivendell plugin request from its Telegram ping.
    The button token resolves (one-shot) to the instance + request; a stale or
    already-handled click just says so. Runs in a thread — accept/reject dispatch
    or claim off the HTTP-less path but still touch the network."""
    if not integrations.installed("rivendell"):      # the ping outlives the plugin
        answer_cb(cb["id"], "Rivendell isn't installed.")
        return
    from bridge import rivendell
    _, op, token = data.split(":", 2)
    resolved = rivendell.resolve_token(token)
    if resolved is None:
        answer_cb(cb["id"], "Already handled.")
        return
    instance_id, key = resolved
    if op == "a":
        ok = rivendell.accept(instance_id, key)
        answer_cb(cb["id"], "Approved — running ✅" if ok else "Already handled.")
        note = "✅ Approved — running" if ok else "(no longer pending)"
    else:
        ok = rivendell.reject(instance_id, key)
        answer_cb(cb["id"], "Dismissed" if ok else "Already handled.")
        note = "🚫 Dismissed" if ok else "(no longer pending)"
    # Drop the buttons and record the decision on the original ping.
    edit(chat_id, msg_id, (cb["message"].get("text") or "").strip() + f"\n\n{note}")


def _owner(chat_id: int, user_id) -> bool:
    """May this tap or reply answer a Rivendell NEEDS YOU question? Only the
    bridge's owner answers: in the owner's chat (DASH_CHAT_ID, where the pings
    go — message ids are per chat), and from an allow-listed user, since in a
    group any member could tap."""
    return chat_id == config.DASH_CHAT_ID and user_id in config.ALLOWED_CHAT_IDS


def _question_callback(cb: dict, chat_id: int, msg_id: int, data: str) -> None:
    """An option button on a Rivendell NEEDS YOU ping (rivendell.ping_question):
    answer the question its run is held on, and turn the ping into the record of
    the answer. A stale tap (answered elsewhere, or the run ended) just loses
    the buttons; one that isn't the owner's, or isn't data we made, answers
    nothing and only stops the button spinning."""
    if not integrations.installed("rivendell"):      # the ping outlives the plugin
        answer_cb(cb["id"], "Rivendell isn't installed.")
        return
    from bridge import rivendell
    parts = data.split(":")
    if (len(parts) != 3 or not parts[2].isdecimal()
            or not _owner(chat_id, (cb.get("from") or {}).get("id"))):
        answer_cb(cb["id"])
        return
    said = rivendell.answer_option(parts[1], int(parts[2]))
    text = (cb["message"].get("text") or "").strip()
    if said is None:
        answer_cb(cb["id"], "Already answered.")
        edit(chat_id, msg_id, text)
        return
    answer_cb(cb["id"], "Answered — the run continues.")
    edit(chat_id, msg_id, f"{text}\n\n✓ You answered: {said}. The run continues.")


def _ask_callback(cb: dict, chat_id: int, msg_id: int, data: str) -> None:
    """A button on a question or an approval (bridge/tgask.py): answer the turn
    held on it, and turn the ping into the record of the answer. A stale tap
    (answered elsewhere, or the turn ended) loses the buttons; one from anyone
    not allowed here answers nothing."""
    parts = data.split(":")
    if len(parts) != 3 or (cb.get("from") or {}).get("id") not in config.ALLOWED_CHAT_IDS:
        answer_cb(cb["id"])
        return
    said, ask = tgask.tap(chat_id, parts[1], parts[2])
    if said is False:   # not one of this card's answers: it still waits, so its buttons stay
        answer_cb(cb["id"], "Open the session to allow this one.")
        return
    if said is None:
        answer_cb(cb["id"], "Already answered.")
        edit_markup(chat_id, msg_id, None)
        return
    answer_cb(cb["id"], "Answered. The turn goes on.")
    html, kb = tgask.answered(ask, said)
    edit(chat_id, msg_id, html, kb, html=True)


def _recs_callback(cb: dict, chat_id: int, msg_id: int, data: str) -> None:
    """Start, Dismiss or a note under a Butler's recommended tasks (bridge/butler_recs.py). Only an allowed
    user, in the chat the Butler is in; the message is redrawn either way, so an old button says how it stands."""
    from bridge import butler_recs, experimental
    parts = data.split(":")
    s = store.get_session(parts[2]) if len(parts) in (4, 5) else None
    if (not s or parts[1] not in ("s", "a", "d", "n", "b", "c") or s["chat_id"] != chat_id
            or (cb.get("from") or {}).get("id") not in config.ALLOWED_CHAT_IDS):
        answer_cb(cb["id"])
        return
    if not experimental.enabled():
        answer_cb(cb["id"], "Butlers are experimental. Turn them on in the dashboard's Settings.")
        return
    if parts[1] == "n":      # asked in a message of its own: your reply to it is the note
        text, keys = butler_recs.ask_note(s, parts[3])
        answer_cb(cb["id"], "" if text else "It can't take a note any more.")
        at = cb.get("message") or {}
        if text:
            send(chat_id, text, keys, markdown=False, thread=at.get("message_thread_id") if at.get("is_topic_message") else None)
        return
    if parts[1] in ("b", "c"):
        clear = parts[1] == "c" and len(parts) == 5 and parts[4].isdecimal()
        why = butler_recs.wrote(s, parts[3], "", int(parts[4])) if clear else ""
        answer_cb(cb["id"], why[:190] or ("Note cleared." if clear else ""))
        text, keys = butler_recs.phone(s, rid=parts[3], said=why)
        if text:
            edit(chat_id, msg_id, text, keys)
        return
    why = butler_recs.tapped(s, parts[1], parts[3])
    answer_cb(cb["id"], why[:190] or ("Dismissed." if parts[1] == "d" else "On the Butler's board."))
    text, keys = butler_recs.phone(s, rid=parts[3], said=why)
    if text:
        edit(chat_id, msg_id, text, keys)


def _recs_note(chat_id: int, sender: "int | None", replied: dict, text: str, thread: "int | None") -> bool:
    """A reply to butler_recs.ask_note's message: the note, never a prompt. False when it isn't one."""
    from bridge import butler_recs
    ref = butler_recs.note_ref(replied) if (replied.get("from") or {}).get("is_bot") and not replied.get("via_bot") else None
    if not ref or sender not in config.ALLOWED_CHAT_IDS:
        return False
    if not text:      # a photo or a sticker: its caption isn't a prompt here either, and "" would clear the note
        send(chat_id, "A note is words only. Reply to that message again with text.", thread=thread)
        return True
    # Off the poll thread: the Butler may live on another machine.
    threading.Thread(target=_recs_note_save, args=(chat_id, ref, text, thread), daemon=True).start()
    return True


def _recs_note_save(chat_id: int, ref: tuple, text: str, thread: "int | None") -> None:
    from bridge import butler_recs, experimental
    s = store.get_session(ref[0])
    if not s or s["chat_id"] != chat_id or not experimental.enabled():
        send(chat_id, "The note wasn't saved: that Butler isn't available here.", thread=thread)
        return
    why = butler_recs.wrote(s, ref[1], text, ref[2])
    # Not kept: their words stay in the chat, and the note as it is now is there to reply to again.
    body, keys = (butler_recs.ask_note(s, ref[1], said=f"⚠️ Your reply wasn't saved. {why}") if why
                  else butler_recs.phone(s, rid=ref[1], said="✓ Note saved. Nothing has started."))
    send(chat_id, body or (f"⚠️ The note wasn't saved. {why}" if why else "✓ Note saved. Nothing has started."), keys,
         markdown=False, thread=thread)


def _spinoff_callback(cb: dict, chat_id: int, msg_id: int, data: str) -> None:
    """▶ Start all under a reply that offered spin-offs (bridge/spinoffs.py): every open row with a
    project starts on its guessed flow, and the button gives way to ⑂ How they're doing: the phone's
    live card (spinoffs.status_text), sent as its own message with ⟳ to redraw it. Only an allowed
    user, in the chat the session is in."""
    from bridge import experimental, spinoffs
    parts = data.split(":")
    s = store.get_session(parts[1]) if len(parts) == 3 else None
    if not s or s["chat_id"] != chat_id or (cb.get("from") or {}).get("id") not in config.ALLOWED_CHAT_IDS:
        answer_cb(cb["id"])
        return
    if not experimental.enabled():
        answer_cb(cb["id"], "Spin-offs are experimental. Turn them on in the dashboard's Settings.")
        return
    status = [[{"text": "⑂ How they're doing", "callback_data": f"sos:{s['id']}:{parts[2]}"}]]
    if data.startswith(("sos:", "sor:")):   # the live card: sent once, then ⟳ redraws it in place
        text = spinoffs.status_text(s["id"], parts[2])
        again = {"inline_keyboard": [[{"text": "⟳ Refresh", "callback_data": f"sor:{s['id']}:{parts[2]}"}]]}
        answer_cb(cb["id"])
        if data.startswith("sor:"):
            edit(chat_id, msg_id, text, again)
        else:
            send(chat_id, text, again, markdown=False)
        return
    try:
        n = spinoffs.start_all(s, parts[2])
    except spinoffs.Refused as e:
        answer_cb(cb["id"], str(e))
    else:
        answer_cb(cb["id"], f"Spun off {n}: each in its own session. This chat hears when they stop.")
    kb = panel_kb(chat_id, s["id"], s.get("project"), "Open session ↗") or {}
    edit_markup(chat_id, msg_id, {"inline_keyboard": status + list(kb.get("inline_keyboard") or [])})


def on_stop(update: dict) -> None:
    """Telegram's Stop under a live answer (stopped_message_generation)."""
    chat_id = (update.get("chat") or {}).get("id")
    if chat_id in config.ALLOWED_CHAT_IDS:
        tglive.stop(chat_id, update.get("draft_id"))


def on_message(msg: dict):
    chat_id = msg["chat"]["id"]
    text = (msg.get("text") or "").strip()
    sent = tgfiles.incoming(msg)

    if not config.ALLOWED_CHAT_IDS:
        print(f"[discovery] chat_id={chat_id} "
              f"({msg['chat'].get('username', '?')}) — add to ALLOWED_CHAT_IDS.")
        send(chat_id, f"Discovery mode. Your chat_id is {chat_id}. "
                      "Add it to ALLOWED_CHAT_IDS and restart.")
        return
    if chat_id not in config.ALLOWED_CHAT_IDS:
        print(f"[blocked] unauthorized chat_id={chat_id}", file=sys.stderr)
        return
    # A topic of a private chat with threads (bridge/tgtopics.py): its session.
    made_topic = msg.get("forum_topic_created")
    thread = msg.get("message_thread_id") if (msg.get("is_topic_message") or made_topic) else None
    if thread and msg["chat"].get("type") == "private":
        state.tg_topics = True     # the bot has topics, whatever boot's getMe said
    if thread and made_topic:
        # The user's new topic is a new session; one the bridge made already has its own.
        if not (msg.get("from") or {}).get("is_bot") and not store.session_by_thread(chat_id, thread):
            name = "" if made_topic.get("is_name_implicit") else made_topic.get("name") or ""   # "" = the titler's
            made = tgtopics.adopt(chat_id, thread, name, state.project_key(chat_id))
            send(chat_id, f"New session in {made['project']}. Write here to talk to it.", thread=thread)
        return
    # A reply to "Note for …" is that recommendation's note (bridge/butler_recs.py), whatever it starts with.
    if _recs_note(chat_id, (msg.get("from") or {}).get("id"), msg.get("reply_to_message") or {}, text, thread):
        return
    if isinstance(msg.get("voice"), dict) and sent:
        tgvoice.on_voice(msg, sent, thread)
        return
    if sent:
        # A file is never a command: its caption is the prompt, or it waits.
        _on_file(chat_id, sent, (msg.get("caption") or "").strip(), thread=thread,
                 msg_id=msg.get("message_id"))
        return
    if not text:
        if thread is None and not made_topic:
            send(chat_id, "Send a text prompt, or /help.")
        return
    # One of your automations' commands (bridge/automations.py).
    if text.startswith("/"):
        from bridge import automations
        said = automations.on_command(chat_id, text)
        if said:
            send(chat_id, said, thread=thread)
            return
    replied = msg.get("reply_to_message") or {}
    # A text reply to a question or an approval (bridge/tgask.py) answers it in
    # those words; it is not a prompt.
    if (replied.get("message_id") and not text.startswith("/")
            and (msg.get("from") or {}).get("id") in config.ALLOWED_CHAT_IDS):
        said, ask = tgask.reply(chat_id, replied["message_id"], text)
        if said is False:
            send(chat_id, "That was already answered, or its turn ended.", thread=thread)
            return
        if said:
            html, kb = tgask.answered(ask, said)
            edit(chat_id, replied["message_id"], html, kb, html=True)
            return
    # A text reply to a Rivendell NEEDS YOU ping answers its question (free text,
    # for when none of the options fit). It is not a prompt. Only the owner's
    # (_owner), and only while Rivendell is installed: anyone else's reply, and
    # any reply once it is removed, stays what any message here is.
    if (_owner(chat_id, (msg.get("from") or {}).get("id")) and replied.get("message_id")
            and not text.startswith("/") and integrations.installed("rivendell")):
        from bridge import rivendell
        said = rivendell.answer_reply(replied["message_id"], text)
        if said is False:
            send(chat_id, "That question was already answered, or its run ended.")
            return
        if said:
            edit(chat_id, replied["message_id"],
                 f"{(replied.get('text') or '').strip()}\n\n"
                 f"✓ You answered: {said}. The run continues.")
            return

    cmd0 = text.split()[0]
    if text in ("/start", "/help"):
        send(chat_id, help_text())
        return
    if cmd0 == "/projects":
        open_browser(chat_id)
        return
    if cmd0 == "/project":
        send(chat_id, f"Active project: {rel(state.project_dir(chat_id))}"
                      + ("" if chat_id in state.active else "  (default — none selected)"))
        return
    if cmd0 == "/app":
        _open_app(chat_id)
        return
    if text == "/new":
        key = state.project_key(chat_id)
        s = store.create_session(chat_id, key, profile_id=profiles.project_default(key))
        # With threads, the new session gets its own topic, and the words go there.
        send(chat_id, "🆕 Fresh Claude session." + (" Write in its topic to talk to it." if tgtopics.on() else ""),
             panel_kb(chat_id, s["id"], key), thread=tgtopics.thread_for(chat_id, s["id"]))
        return
    if cmd0 == "/server":
        threading.Thread(target=handle_server,
                         args=(chat_id, text[len("/server"):].strip()),
                         daemon=True).start()
        return
    if cmd0 == "/logs":
        handle_logs(chat_id, text[len("/logs"):].strip())
        return
    if cmd0 == "/map":
        threading.Thread(target=_handle_map,
                         args=(chat_id, text[len("/map"):].strip()),
                         daemon=True).start()
        return
    if cmd0 == "/next":
        # Scouting spawns a read-only agent per changed repo — always off-thread.
        threading.Thread(target=_handle_next,
                         args=(chat_id, text[len("/next"):].strip()),
                         daemon=True).start()
        return
    if cmd0 == "/report":
        back = 1 if text[len("/report"):].strip() == "last" else 0
        send(chat_id, report.render(report.weekly(chat_id, back=back)))
        return
    if cmd0 in ("/accounts", "/policy", "/goal"):
        # /accounts reads every account's usage meter — network, so off-thread.
        threading.Thread(target=handle_fallback_command, args=(chat_id, text),
                         daemon=True).start()
        return
    if cmd0 == "/profile":
        handle_profile_command(chat_id, text)
        return
    if cmd0 in ("/agents", "/tell"):
        send(chat_id, handle_agents_command(chat_id, text, thread), thread=thread)
        return
    if cmd0 == "/work":
        send(chat_id, handle_work_command(chat_id, thread), thread=thread, markdown=False)
        return
    if cmd0 == "/butler":
        said, sid = handle_butler_command(chat_id, text)
        key = state.project_key(chat_id)
        send(chat_id, said, panel_kb(chat_id, sid, key, "🛎 Open the board") if sid else None,
             thread=tgtopics.thread_for(chat_id, sid) if sid else thread, markdown=False)
        return
    if cmd0 == "/machine":
        from bridge import tghold
        said, kb = tghold.machine_text()
        send(chat_id, said, kb)
        return
    if text == "/status":
        from bridge import tgboard
        if tgboard.status(chat_id, msg["chat"].get("type") == "private"):
            return
        running = state.running_chats()
        st = f"busy · {len(running)} run(s)" if running else "idle"
        key = state.project_key(chat_id)
        s = store.latest_session(chat_id, key)
        sid = (s["title"] or s["id"][:8]) if s else "none yet"
        send(chat_id, f"Project: {rel(state.project_dir(chat_id))}\nClaude: {st}\n"
                      f"Server: {server_status()}\n"
                      f"Mini App: {'live' if state.miniapp_url else 'off'}\n"
                      f"Session: {sid}",
             panel_kb(chat_id, s["id"] if s else None, key))
        return

    _run_prompt(chat_id, text, thread=thread, msg_id=msg.get("message_id"))


def handle_work_command(chat_id: int, thread=None) -> str:
    """/work: the project's list. A task starts from the dashboard's Work panel (bridge/worklist.py)."""
    from bridge import experimental, worklist
    if not experimental.enabled():
        return "The work list is experimental. Turn it on in the dashboard's Settings."
    s = (store.session_by_thread(chat_id, thread) if thread else None) \
        or store.latest_session(chat_id, state.project_key(chat_id))
    root = worklist.root_of((s or {}).get("cwd"))
    return worklist.briefly(root) if root else "No project here yet. Send a prompt first."


def handle_butler_command(chat_id: int, text: str) -> "tuple[str, str | None]":
    """/butler: the project's Butler (bridge/butler.py) and its board, as text; your next messages
    go to it. /butler new starts one."""
    from bridge import butler
    key = state.project_key(chat_id)
    arg = text.strip()[len("/butler"):].strip().lower()
    found = next((r for r in store.list_sessions(chat_id, key, max_age_secs=None)
                  if r.get("butler") and not r.get("archived") and not (r.get("origin") or "").startswith("mirror:")), None)
    if arg == "new":
        s = store.create_session(chat_id, key, origin="telegram", cwd=state.project_dir(chat_id),
                                 profile_id=profiles.project_default(key))
        try:
            butler.elevate(s, by="you")
        except butler.Refused as e:
            store.delete_session(s["id"])
            return str(e), None
        butler.placeholder(store.get_session(s["id"]) or s)
        return ("🛎 Your Butler is ready. Tell it what you want done: it starts each piece in its own session, "
                "follows them and brings you their questions."), s["id"]
    if not found:
        return "No Butler in this project yet. /butler new starts one.", None
    store.touch_session(found["id"])
    b = store.get_session(found["id"]) or found
    if arg == "updates" or arg.startswith("updates "):
        from bridge import butler_updates
        page, code = butler_updates.get(b, 0, arg[7:].strip(), "")
        if code != 200:
            return page.get("error", "Could not reach this Butler."), b["id"]
        lines = [f"#{x['task']} {x['title']} · {x['heading'] or x['kind']}\n{x['body'][:450]}" for x in page.get("items", [])[:6]]
        return ("\n\n".join(lines)[:3800] + "\n\nOpen Updates on the board for full messages and reports."
                if lines else "No matching task updates."), b["id"]
    v, code = butler.get(b)
    if code != 200 or "tasks" not in v:
        return v.get("error", "Could not reach this Butler."), b["id"]
    lines = [f"🛎 {b.get('title') or 'Butler'} — your messages here go to it."]
    health = v.get("health") or {}
    if health:
        lines.append(f"{len(v['tasks'])} / {health['capacity']} on board · {health['archived']} archived"
                     f" · {health['turns']} turns")
    if not v["tasks"] and not health.get("archived"):
        lines.append("No tasks yet.")
    for r in v["tasks"]:
        bar = ""
        if r.get("plan"):
            p = r["plan"]
            k = round(10 * p["done"] / max(1, p["total"]))
            bar = f" [{'■' * k}{'□' * (10 - k)}] {p['done']}/{p['total']}"
        icon = {"working": "⏳", "needs": "❓", "waiting": "⧖", "parked": "⏸", "stopped": "◼", "stalled": "⚠",
                "done": "✅", "failed": "✖", "cancelled": "—", "queued": "·", "starting": "…"}.get(r["live"] or "", "·")
        where = f" · {r['node_name']}" if r.get("node_name") else ""
        lines.append(f"{icon} #{r['seq']} {r['title']}{where}{bar}\n    {r['label']}")
        for c in r.get("cards") or []:
            what = (((c.get("questions") or [{}])[0] or {}).get("question") if c.get("kind") == "question"
                    else f"permission: {c.get('summary') or c.get('tool_name')}")
            lines.append(f"    ❓ {what} — in “{r['session_title'] or r['title']}”")
    from bridge import butler_overlap
    # Two tasks at least, or there is nothing to compare. A machine from before this answers 404: nothing to say.
    got, code = butler_overlap.get(b) if len(v["tasks"]) > 1 else ({}, 200)
    for p in got.get("pairs") or [] if code == 200 else []:
        x, y = p["tasks"]
        more = f" +{p['count'] - 3}" if p["count"] > 3 else ""
        lines.append(f"⚠ #{x['seq']} and #{y['seq']} may overlap: "
                     + ", ".join(butler_overlap.file_words(f) for f in p["files"][:3]) + more)
    return "\n".join(lines), b["id"]


def handle_agents_command(chat_id: int, text: str, thread=None) -> str:
    """/agents and /tell: the same channel the grid drives (bridge/channel.py)."""
    from bridge import agent_tree, channel, experimental
    if not experimental.enabled():
        return "Multi-agent chats are experimental. Turn them on in the dashboard's Settings."
    s = (store.session_by_thread(chat_id, thread) if thread else None) \
        or store.latest_session(chat_id, state.project_key(chat_id))
    if not s:
        return "No chat here yet."
    cmd, _, rest = text.strip().partition(" ")
    rest = rest.strip()
    if cmd == "/tell":
        to, _, words = rest.partition(" ")
        if not to or not words.strip():
            return "Usage: /tell <agent> <text>"
        if channel._target(s, to) is None and to != "all":
            return f"No agent is called {to}. /agents lists them."
        channel.human_message(s, to, words.strip())
        return f"Sent to {to}."
    if rest == "stop":
        return f"Stopped {channel.stop_all(s)} running."
    if rest in ("hold", "release"):
        channel.set_held(s, rest == "hold")
        return "The channel is on hold." if rest == "hold" else "The channel is released."
    rows = [r for r in agent_tree.tree(s)]
    if not rows:
        return "Only the main agent is working in this chat."
    lines = [f"{'⏳' if r['status'] == 'running' else '·'} {r['name']} · {r['provider']} · "
             f"{r['status']}{' · needs you' if r['needs'] else ''}" for r in rows]
    held = " The channel is on hold." if channel.config_for(s).get("held") else ""
    return "\n".join(lines) + f"\n\n/tell <agent> <text> · /agents stop|hold|release.{held}"


def _run_prompt(chat_id: int, text: str, files: list[str] | None = None, *,
                thread: "int | None" = None, msg_id: "int | None" = None) -> None:
    """Plain text -> prompt to Claude, run live (bridge/tglive.py), with any
    files sent before it: in a topic, its session; else the active project's.
    A run in another project/session is unaffected; a busy session keeps the
    files waiting for the next try. Behind a voice message that is still being
    written out for the same session, it waits its turn (bridge/tgvoice.py)."""
    session = _session_for(chat_id, thread)
    files = (files or []) + tgfiles.take(chat_id)
    if not tgvoice.after(session["id"], lambda: _start(chat_id, store.get_session(session["id"]) or session, text,
                                                       files + tgvoice.forwarded(chat_id, session["id"]), thread=thread, msg_id=msg_id)):
        _start(chat_id, session, text, files, thread=thread, msg_id=msg_id)


def _session_for(chat_id: int, thread: "int | None") -> dict:
    """The session a prompt sent here goes to."""
    if thread:
        return (store.session_by_thread(chat_id, thread)
                or tgtopics.adopt(chat_id, thread, "", state.project_key(chat_id)))
    key = state.project_key(chat_id)
    return store.ensure_session(chat_id, key, profile_id=profiles.project_default(key))


def _start(chat_id: int, session: dict, text: str, files: "list[str]", *,
           thread: "int | None", msg_id: "int | None") -> None:
    # With threads, the answer goes to the session's topic, wherever the prompt was typed.
    tglive.start(chat_id, session, text, files, msg_id=msg_id,
                 thread=thread or tgtopics.thread_for(chat_id, session["id"]))


def _on_file(chat_id: int, sent: dict, caption: str, *, thread: "int | None" = None,
             msg_id: "int | None" = None) -> None:
    """Download off the poll thread (up to 20 MB), then run the caption with it,
    or hold it for the next message when there's no caption."""
    why = tgfiles.too_big(sent)
    if why:
        send(chat_id, why, thread=thread)
        return

    threading.Thread(target=lambda: _take_file(chat_id, sent, caption, thread=thread, msg_id=msg_id),
                     daemon=True).start()


def _take_file(chat_id: int, sent: dict, caption: str, *, thread: "int | None", msg_id: "int | None",
               session: "dict | None" = None, files: "list[str] | None" = None) -> None:
    """The download, and what follows. `session`: the caption runs there now, with the `files` that
    already waited (a voice message at the head of its line, bridge/tgvoice.py)."""
    try:
        path = tgfiles.save(sent)
    except ValueError as e:
        send(chat_id, str(e), thread=thread)
        path = None
    got = [*(files or []), *([path] if path else [])]
    if caption and path:
        if session:
            _start(chat_id, session, caption, got, thread=thread, msg_id=msg_id)
        else:
            _run_prompt(chat_id, caption, got, thread=thread, msg_id=msg_id)
        return
    # shortcut: held files wait per chat, not per topic; key them by thread if two topics' files ever mix.
    n = 0
    for p in got:
        n = tgfiles.hold(chat_id, p)
    if path:
        send(chat_id, f"📎 Got {os.path.basename(path)}. "
                      + ("It goes" if n == 1 else f"These {n} files go")
                      + " with your next message.", thread=thread)


# --- fallback ladder: the usage-limit approval card + /accounts, /policy ------

def _fallback_callback(cb: dict, chat_id: int, msg_id: int, data: str) -> None:
    """Buttons on the usage-limit card: fb:a:<sid>:<slot> | fb:w:<sid>.
    Owner-scoped — a card only spends the accounts of the chat whose session it
    belongs to."""
    parts = data.split(":", 3)
    sid = parts[2] if len(parts) > 2 else ""
    session = store.get_session(sid) if sid else None
    if not session or session["chat_id"] != chat_id:
        answer_cb(cb["id"])
        return
    kind = parts[1]
    if kind == "w":
        answer_cb(cb["id"], "Waiting for reset")
        _fallback_line(cb, chat_id, msg_id, tgboard.CARD_LINE["w"])
        # The card's answer, so the bell stops asking (bridge/notices.py needs()),
        # and so does the dashboard chat's card (the parked status's offer).
        limits.offer(sid, None)
        notices.emit("waiting", sid, body="You chose to wait for the usage limit to reset.")
        return
    if kind == "a" and len(parts) == 4 and parts[3].isdigit():
        slot = int(parts[3])
        rung = {"kind": "account", "slot": slot, "label": f"account {slot}"}
    else:
        answer_cb(cb["id"])
        return
    answer_cb(cb["id"], "Starting…")
    taken = ladder.take(session, chat_id, rung)
    _fallback_line(cb, chat_id, msg_id,
                   f"↪ Continuing on {rung['label']}." if taken else
                   "⚠️ Couldn't hand the work over — still parked until the limit resets.")


def _fallback_line(cb: dict, chat_id: int, msg_id: int, line: str) -> None:
    """The card's answer: its text rewritten, or its caption when it is a limit card."""
    if (cb.get("message") or {}).get("widget") is not None:
        tgboard.card_caption(chat_id, msg_id, line)
    else:
        edit(chat_id, msg_id, line)


def _relogin_callback(cb: dict, chat_id: int, msg_id: int, data: str) -> None:
    """The button on a dead-login message (re:<slot>): sign that same account
    back in. The sign-in parks on its code prompt, so /accounts code <code>
    finishes it exactly like an add does — and the turn its expired login killed
    resumes itself from there (bridge/runner.py's resume_after_login)."""
    slot = data.split(":", 1)[1]
    answer_cb(cb["id"], "Starting the sign-in…")
    try:
        began = accounts.begin_login(slot=int(slot) if slot.isdigit() else None)
    except (accounts.LoginFailed, ValueError) as e:
        send(chat_id, f"⚠️ {e}")
        return
    send(chat_id, f"Sign in again as account {began['slot']}, then send me the code "
                  "it gives you:\n\n/accounts code <the code>",
         {"inline_keyboard": [[{"text": "🔓 Open the sign-in page",
                                "url": began["url"]}]]})


def _policy_text() -> str:
    return ("Usage-limit fallback: what happens when a chat hits the limit.\n\n"
            f"Current default: {ladder.default_policy()}\n\n"
            "/policy ask — offer the choices, stay parked until you pick\n"
            "/policy auto — switch to the best other account at once\n"
            "/policy wait — only wait for the reset\n\n"
            "Sets the active project's latest chat; new chats use the default.")


def _accounts_text() -> str:
    rows = accounts.list_accounts()
    if not rows:
        return ("No Claude login found. Run `claude /login` in a terminal, then "
                "/accounts add.")
    lines = []
    for a in rows:
        m = accounts.meter(a["slot"])
        # Both windows: the weekly cap is usually what's binding, but its reset
        # is days out, so the 5-hour one is the answer to "when can I go again".
        # Clock times, not "in 2h14m": this text sits in chat history, where a
        # countdown is a lie five minutes later.
        parts = []
        for tag, b in (("5h", m["five_hour"]), ("week", m["seven_day"])):
            if not b:
                continue
            at = usage.resets_epoch(b.get("resets_at"))
            parts.append(f"{tag} {max(0, 100 - round(b['percent']))}% left"
                         + (f", resets {limits.when_tg(at)}" if at else ""))
        meter = " · ".join(parts) or (
            "usage unknown" if m["logged_in"] else "login expired — /accounts login")
        tags = " (default)" if a["default"] else ""
        tags += " (disabled)" if a["disabled"] else ""
        tags += " (out of Auto-switch)" if not a["auto_switch"] else ""
        plan = f"{a['plan']} · " if a.get("plan") else ""
        lines.append(f"{a['slot']}. {a['email'] or 'unknown'} — {plan}{meter}{tags}")
    return ("Claude accounts:\n" + "\n".join(lines) +
            "\n\n/accounts login — sign in as another account (link + code, no terminal)\n"
            "/accounts add — snapshot the login currently in ~/.claude\n"
            "/accounts remove <n> · /accounts disable <n> · /accounts enable <n>")


def handle_fallback_command(chat_id: int, text: str) -> bool:
    """Handle /accounts, /policy and /goal. Returns whether the text was ours."""
    cmd, _, arg = text.strip().partition(" ")
    arg = arg.strip()
    if cmd == "/goal":
        # This chat's session, as /policy: goals.set_by_user is /goal on every
        # surface — set it (and start now when idle), or clear it when bare.
        from bridge import goals
        s = store.latest_session(chat_id, state.project_key(chat_id))
        if not s:
            send(chat_id, "No chat here yet — send a prompt first.")
            return True
        had = goals.get(s["id"])
        goal, refusal = goals.set_by_user(s, arg)
        if refusal:
            send(chat_id, refusal)
        elif goal:
            send(chat_id, f"◎ Goal set — {goals.title_of(goal)}\nClaude re-prompts itself after "
                          f"each turn until it's done, {goals.MAX_ITER} turns at most. /goal alone clears it.")
        else:
            send(chat_id, "Goal cleared." if had else
                 "No goal here. /goal <objective> keeps Claude working until it's true.")
        return True
    if cmd == "/policy":
        if not arg:
            send(chat_id, _policy_text())
        elif arg not in ladder.POLICIES:
            send(chat_id, f"Unknown policy {arg!r}. Use: " +
                 ", ".join(ladder.POLICIES))
        else:
            s = store.latest_session(chat_id, state.project_key(chat_id))
            if not s:
                send(chat_id, "No chat here yet — send a prompt first.")
            else:
                store.set_fallback_policy(s["id"], arg)
                send(chat_id, f"✅ Fallback policy for this chat: {arg}")
        return True
    if cmd != "/accounts":
        return False
    verb, _, rest = arg.partition(" ")
    rest = rest.strip()
    try:
        if verb == "add":
            slot = accounts.add()
            send(chat_id, f"✅ Added the current login as account {slot}. "
                          "It stays available while you log back in as your usual one."
                          + _new_login_profile(slot))
        elif verb == "login":
            # The sign-in parks on its code prompt in a fresh profile; /accounts
            # code <code> finishes it. Nothing here touches the ambient login.
            began = accounts.begin_login()
            send(chat_id, f"Open this and sign in as the account you want to add:\n\n"
                          f"{began['url']}\n\nThen send: /accounts code <the code it gives you>")
        elif verb == "code" and rest:
            waiting = accounts.pending_login()
            if not waiting:
                send(chat_id, "No sign-in is waiting for a code. Start one with "
                              "/accounts login.")
            else:
                done = accounts.submit_login_code(waiting["slot"], rest)
                who = done["email"] or "that account"
                send(chat_id, f"✅ Signed back in as {who} (account {done['slot']})."
                     if done.get("relogin") else
                     f"✅ Added {who} as account {done['slot']}."
                     + _new_login_profile(done["slot"]))
        elif verb in ("remove", "disable", "enable") and rest.isdigit():
            getattr(accounts, verb)(int(rest))
            send(chat_id, f"✅ Account {rest} {verb}d.")
        else:
            send(chat_id, _accounts_text())
    except accounts.NoLogin:
        send(chat_id, "No login in ~/.claude to copy. Run `claude /login` in a "
                      "terminal first, then /accounts add.")
    except accounts.LoginFailed as e:
        send(chat_id, f"⚠️ {e}")
    except ValueError as e:
        send(chat_id, f"⚠️ {e}")
    return True


def _new_login_profile(slot: int) -> str:
    """The reply line naming the profile an added login gets
    (profiles.add_default), so the person knows how to switch to it."""
    p = next((p for p in profiles.all_profiles()
              if (p.get("agent") or profiles.CLAUDE) == profiles.CLAUDE
              and p.get("account") == str(slot)), None)
    return f"\nIts profile: /profile {p['name']}" if p else ""


def _left_note(p: dict) -> str:
    """' · 91% left' on a Claude profile whose login's meter reads, so the list
    shows how much quota a switch would give you."""
    if (p.get("agent") or profiles.CLAUDE) != profiles.CLAUDE:
        return ""
    left = accounts.headroom(profiles.claude_slot(p) or accounts.DEFAULT_SLOT)
    return "" if left is None else f" · {left}% left"


def handle_profile_command(chat_id: int, text: str) -> None:
    """/profile — list profiles; /profile <name> — bind this chat's session;
    /profile none — unbind (it keeps running what the profile gave it)."""
    arg = text[len("/profile"):].strip()
    s = store.latest_session(chat_id, state.project_key(chat_id))
    rows = profiles.all_profiles()
    cur = (s or {}).get("profile_id")
    note = _left_note
    from bridge import node_client, node_run
    if s and (nid := node_run.current(s)):
        # Its turns run on a paired node, on that node's logins: its profiles are the ones.
        try:
            got = node_client.api(nid, "GET", "/local/profiles") or {}
        except node_client.NodeError as e:
            send(chat_id, f"⚠️ This chat runs on another machine, which didn't answer: {e}")
            return
        rows = [p for p in got.get("profiles") or [] if isinstance(p, dict) and p.get("id")]
        cur = node_run.node_profile(s, nid) or got.get("default")
        note = lambda p: ""   # noqa: E731 — this machine's meters say nothing of that one's logins
    if not arg:
        lines = [f"{'✅' if p['id'] == cur else '•'} {p['name']} — {p.get('agent') or 'claude'}"
                 f"{' · ' + p['model'] if p.get('model') else ''}{note(p)}" for p in rows]
        send(chat_id, ("\n".join(lines) or "No profiles yet — make one in the dashboard.")
             + "\n\n/profile <name> binds this chat's session · /profile none unbinds")
        return
    if not s:
        send(chat_id, "No chat here yet — send a prompt first.")
        return
    pid = "" if arg.lower() == "none" else next(
        (p["id"] for p in rows if p["name"].lower() == arg.lower()), None)
    if pid is None:
        send(chat_id, f"No profile named {arg!r}. /profile lists them.")
        return
    out, code = node_run.bind_profile(s, pid) or profiles.bind(s, pid)
    send(chat_id, f"✅ {'Profile: ' + arg if pid else 'Profile removed'}" if code == 200
         else f"⚠️ {out['error']}")


def handle_callback(cb: dict):
    chat_id = cb["message"]["chat"]["id"]
    msg_id = cb["message"]["message_id"]
    data = cb.get("data", "")

    if config.ALLOWED_CHAT_IDS and chat_id not in config.ALLOWED_CHAT_IDS:
        answer_cb(cb["id"])
        return

    cur = state.browse.get(chat_id, config.BASE_PATH)

    if data.startswith("nav:"):
        idx = int(data.split(":", 1)[1])
        dirs = list_dirs(cur)
        if 0 <= idx < len(dirs):
            target = os.path.join(cur, dirs[idx])
            if within_base(target):
                state.browse[chat_id] = target
        answer_cb(cb["id"])
        text, kb = browser_view(chat_id)
        edit(chat_id, msg_id, text, kb)

    elif data == "up":
        parent = os.path.dirname(cur)
        state.browse[chat_id] = parent if within_base(parent) else config.BASE_PATH
        answer_cb(cb["id"])
        text, kb = browser_view(chat_id)
        edit(chat_id, msg_id, text, kb)

    elif data == "use":
        state.active[chat_id] = cur   # per-project sessions resolve on first message
        answer_cb(cb["id"], "Selected ✅")
        edit(chat_id, msg_id, f"✅ Active project: {rel(cur)}")
        send(chat_id,
             "Now you can:\n"
             "• send a prompt to work on it\n"
             "• /app to open the control panel\n"
             f"• /server to start it (default: {config.START_CMD})\n"
             "• /preview to open it in your browser")

    elif data.startswith("fb:"):
        _fallback_callback(cb, chat_id, msg_id, data)

    elif data.startswith("re:"):
        threading.Thread(target=_relogin_callback,
                         args=(cb, chat_id, msg_id, data), daemon=True).start()

    elif data.startswith("nx:"):
        threading.Thread(target=_next_callback,
                         args=(cb, chat_id, msg_id, data), daemon=True).start()

    elif data.startswith("cr:"):
        threading.Thread(target=_call_review_callback,
                         args=(cb, chat_id, msg_id, data), daemon=True).start()

    elif data.startswith("rv:"):
        threading.Thread(target=_rivendell_callback,
                         args=(cb, chat_id, msg_id, data), daemon=True).start()

    elif data.startswith("rq:"):
        threading.Thread(target=_question_callback,
                         args=(cb, chat_id, msg_id, data), daemon=True).start()

    elif data.startswith("ta:"):
        threading.Thread(target=_ask_callback,
                         args=(cb, chat_id, msg_id, data), daemon=True).start()

    elif data.startswith("tv:"):
        threading.Thread(target=tgvoice.on_tap,
                         args=(cb, chat_id, msg_id, data), daemon=True).start()

    elif data.startswith("br:"):
        threading.Thread(target=_recs_callback,
                         args=(cb, chat_id, msg_id, data), daemon=True).start()

    elif data.startswith(("so:", "sos:", "sor:")):
        threading.Thread(target=_spinoff_callback,
                         args=(cb, chat_id, msg_id, data), daemon=True).start()

    elif data == "tgh:hand":
        # On the poll thread on purpose: the hand-over confirms this tap before standing by.
        from bridge import tghold
        answer_cb(cb["id"], "Handing over")
        edit(chat_id, msg_id, tghold.handed_text())
        tghold.hand_over()

    else:
        answer_cb(cb["id"])
