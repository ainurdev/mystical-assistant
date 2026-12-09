"""Which machine answers the Telegram bot, when more than one runs Mystical on its token.

Telegram gives a bot's updates to one getUpdates poller at a time: a second poll
ends the first with 409 Conflict. Two bridges set up from the same .env (a PC and
a laptop) used to poll again on every 409, silently, so each took the other's
messages at random, a button under one machine's message reached the other, and
the Mini App button opened whichever had started last.

So one bridge holds the bot and any other stands by:
  - holding: polls, answers, sends, and owns the chats' menu button.
  - standby: polls nothing and sends nothing (telegram.tg refuses all but reads),
    so nothing it says carries a button only it could answer. Every LOOK_EVERY
    seconds it looks whether the holder is still there.

A look changes nothing at Telegram: getUpdates with no offset (confirms nothing),
no allowed_updates (keeps the holder's list) and limit 1. Its long poll ends the
holder's, which polls again within a second or two and so ends ours with a 409:
the holder is there. A long poll that runs out untouched, or the same update left
unconfirmed for PENDING_FOR, means nobody holds the bot. A standby takes it only
once it has stayed unheld for QUIET_FOR, longer than the holder takes to restart,
so a restart doesn't move the bot.

The holder reads one 409 as a look and polls again. CONFLICTS of them within
CONFLICT_WINDOW is another machine polling without letup (an older bridge, or two
that both think they hold it): this one stands by, its first look a random
YIELD_WAIT away, so of two that both yield the first to look takes it. An older
bridge never yields, so it keeps the bot.

The first 409 marks the bot shared (telegram_hold.json beside the DB); until then
a lone bridge polls exactly as before. A shared bot is looked at before a cold
start polls, but a holder restarting within RECENT holds right away. A holder
that hasn't polled for LOST (a sleep, a long outage) looks before polling again.

Moving it by hand: /machine in Telegram or Hand over in System ▸ Telegram makes
the holder stand by without looking for HANDOFF_WAIT, time for the other machine
to take it (it says so in the chat); if none does, this one takes it back. Answer
here holds the bot and ignores 409s for FORCE, so the holder sees a fight and
stands by.

shortcut: a machine that once shared the bot looks before every cold start (about
LOOK_POLL seconds) for good; forgetting that after a quiet month is not done.
"""

from __future__ import annotations

import json
import os
import random
import socket
import sys
import threading
import time
from collections import deque
from typing import Callable

from bridge import config, telegram

HOLDING, STANDBY = "holding", "standby"

CONFLICTS = 6
CONFLICT_WINDOW = 15
LOOK_EVERY = 20
LOOK_JITTER = 5
LOOK_POLL = 10
PENDING_FOR = 15
QUIET_FOR = 40
RECENT = 40
LOST = 45
YIELD_WAIT = (20.0, 60.0)
HANDOFF_WAIT = 120
FORCE = 60
SEEN_LATELY = 120
LOG_EVERY = 60

_wake = threading.Event()
_role = HOLDING
_since = 0.0
_shared = False
_checked = True
_conflicts: deque = deque()
_other: "float | None" = None
_next_look = 0.0
_quiet_since: "float | None" = None
_two_looks = True
_say = ""
_last_ok = 0.0
_force_until = 0.0
_took_at: "float | None" = None
_refused = False
_hand = False
_take = False
_webhook = False
_offset = 0
_poll_thread: "int | None" = None
_on_hold: "Callable[[str], None] | None" = None
_hold_pending: "str | None" = None
_logged: "dict[str, float]" = {}


def _file() -> str:
    return os.path.join(os.path.dirname(config.BRIDGE_DB), "telegram_hold.json")


def _load() -> dict:
    try:
        with open(_file(), encoding="utf-8") as f:
            d = json.load(f)
    except (OSError, ValueError):
        return {}
    return d if isinstance(d, dict) else {}


def _save() -> None:
    path = _file()
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"shared": _shared, "role": _role, "at": time.time()}, f)
        os.replace(tmp, path)
    except OSError as e:
        print(f"[telegram] can't save which machine holds the bot: {e}", file=sys.stderr)


def _log(key: str, line: str) -> None:
    now = time.time()
    if now - _logged.get(key, 0) >= LOG_EVERY:
        _logged[key] = now
        print(line, file=sys.stderr)


def _name() -> str:
    try:
        from bridge import node_trust
        return node_trust.node_name()
    except Exception:  # noqa: BLE001 - a name for a message, never what stops one
        return socket.gethostname().split(".")[0] or "this machine"


def _ago(ts: float) -> str:
    s = max(0, int(time.time() - ts))
    if s < 90:
        return f"{s} s ago"
    if s < 5400:
        return f"{s // 60} min ago"
    return f"{s // 3600} h ago"


def _set(role: str, now: float) -> None:
    global _role, _since
    changed = role != _role
    _role, _since = role, now
    telegram.standby = role != HOLDING
    if changed:
        _save()


def boot(on_hold: "Callable[[str], None]") -> None:
    """Whether this bridge starts out holding the bot, decided before anything sends.
    No network here: a shared bot's first look is the poll loop's. on_hold(note) runs
    on the poll thread each time this machine starts holding the bot, note being what
    to tell the chats ("" for nothing)."""
    global _on_hold, _shared, _hold_pending, _last_ok
    _on_hold = on_hold
    d = _load()
    _shared = bool(d.get("shared"))
    now = time.time()
    try:
        at = float(d.get("at") or 0)
    except (TypeError, ValueError):
        at = 0.0
    if not _shared or (d.get("role") == HOLDING and now - at < RECENT):
        _set(HOLDING, now)
        _last_ok = now
        _hold_pending = ""
    else:
        _stand_by_for(now, 0, two=False, say="start")


def stop() -> None:
    """At shutdown: what this machine was, for a restart within RECENT to pick up."""
    if config.TOKEN:
        _save()


def updates(offset: int) -> list:
    """The poll loop's one call: this machine's updates while it holds the bot, [] while
    it stands by (after waiting for its next look, a few seconds at most)."""
    global _offset, _poll_thread, _hold_pending
    _offset, _poll_thread = offset, threading.get_ident()
    if _hold_pending is not None:
        note, _hold_pending = _hold_pending, None
        _run_on_hold(note)
    if _role == HOLDING:
        return _poll(offset)
    _stand_by()
    return []


def _run_on_hold(say: str) -> None:
    if not _on_hold:
        return
    try:
        _on_hold(_note(say))
    except Exception as e:  # noqa: BLE001 - the poll loop goes on whatever the hello did
        print(f"[telegram] taking the bot: {e!r}", file=sys.stderr)


def _note(say: str) -> str:
    name = _name()
    if say == "back":
        return f"📡 No other machine took over, so {name} answers this chat again."
    if say:
        return f"📡 {name} answers this chat now. /machine to hand it to your other machine."
    return ""


def _poll(offset: int) -> list:
    global _last_ok, _webhook
    now = time.time()
    if _hand:
        _hand_over_now(offset, now)
        return []
    if _shared and now - _last_ok > LOST:
        _log("lost", f"[telegram] no poll for {int(now - _last_ok)} s: looking whether another machine holds the bot")
        _stand_by_for(now, 0, two=False, say="")
        return []
    started = time.time()
    got = telegram.get_updates(offset)
    r = telegram.refusal
    now = time.time()
    # Any answer from Telegram, a refusal too, is contact; the network failing isn't,
    # nor a poll that took far longer than it can (it froze with the machine asleep).
    if (r is None or r.get("error_code")) and now - started < config.POLL_TIMEOUT + 20:
        _last_ok = now
    if r is None:
        _webhook = False
        return got
    if r.get("error_code") == 409:
        if "webhook" in str(r.get("description") or "").lower():
            _webhook = True
            _log("webhook", "[telegram] a webhook is set on this bot, so it can't be polled: "
                            "delete it (deleteWebhook) to use the bot here")
            time.sleep(10)
            return []
        _conflict(offset, now)
    return []


def _conflict(offset: int, now: float) -> None:
    global _shared, _other, _refused
    _other = now
    if not _shared:
        _shared = True
        _save()
    _conflicts.append(now)
    while _conflicts and now - _conflicts[0] > CONFLICT_WINDOW:
        _conflicts.popleft()
    _log("409", "[telegram] another machine polled this bot (409 Conflict)")
    if _hand:
        _hand_over_now(offset, now)
        return
    if now < _force_until or len(_conflicts) < CONFLICTS:
        return
    _conflicts.clear()
    if _took_at is not None and now - _took_at < FORCE + 30:
        _refused = True
    print("[telegram] another machine keeps polling this bot: standing by", file=sys.stderr)
    _stand_by_for(now, random.uniform(*YIELD_WAIT), two=False, say="start")


def _hand_over_now(offset: int, now: float) -> None:
    global _hand
    _hand = False
    _confirm(offset)
    print(f"[telegram] handed the bot over: not looking for {HANDOFF_WAIT} s", file=sys.stderr)
    _stand_by_for(now, HANDOFF_WAIT, two=False, say="back")


def _confirm(offset: int) -> None:
    """Confirm everything before offset, so the next holder doesn't answer it again.
    timeout 0 and limit 1: what comes back stays unconfirmed, for the next holder."""
    if offset:
        telegram.poll(offset=offset, timeout=0, limit=1)


def _stand_by_for(now: float, wait: float, *, two: bool, say: str) -> None:
    global _checked, _next_look, _two_looks, _say, _quiet_since, _hand
    _set(STANDBY, now)
    _hand = False
    _checked, _quiet_since = False, None
    _next_look, _two_looks, _say = now + wait, two, say


def _hold(now: float, say: str, force: bool = False) -> None:
    global _last_ok, _quiet_since, _force_until, _took_at, _refused, _take, _hand
    _set(HOLDING, now)
    _take = _hand = False
    _conflicts.clear()
    _last_ok, _quiet_since, _refused = now, None, False
    if force:
        _force_until, _took_at = now + FORCE, now
    print(f"[telegram] {_name()} holds the bot now", file=sys.stderr)
    _run_on_hold(say)


def _stand_by() -> None:
    global _take, _other, _checked, _quiet_since, _next_look, _two_looks, _say
    now = time.time()
    if _take:
        _take = False
        _hold(now, "take", force=True)
        return
    if now < _next_look:
        _wake.wait(min(_next_look - now, 5.0))
        _wake.clear()
        return
    seen = _look()
    now = time.time()
    if seen == "there":
        _other, _checked, _quiet_since = now, True, None
        _next_look = now + LOOK_EVERY + random.uniform(-LOOK_JITTER, LOOK_JITTER)
        _two_looks, _say = True, "quiet"
    elif seen == "quiet":
        _checked = True
        if _two_looks and (_quiet_since is None or now - _quiet_since < QUIET_FOR):
            _quiet_since = _quiet_since or now
            _next_look = _quiet_since + QUIET_FOR
            return
        _hold(now, _say)
    else:
        _next_look = now + (30 if _webhook else 5)


def _look() -> str:
    """'there', 'quiet' or 'unknown' (the network, a webhook): see the module doc."""
    global _webhook
    first: "tuple[int, float] | None" = None
    while True:
        started = time.time()
        d = telegram.poll(timeout=LOOK_POLL, limit=1)
        now = time.time()
        if not d.get("ok"):
            _webhook = d.get("error_code") == 409 and "webhook" in str(d.get("description") or "").lower()
            return "there" if d.get("error_code") == 409 and not _webhook else "unknown"
        _webhook = False
        res = d.get("result") or []
        if not res:
            return "quiet" if now - started >= LOOK_POLL - 1 else "unknown"
        uid = res[0].get("update_id")
        if first is not None and uid != first[0]:
            return "there"
        if first is None:
            first = (uid, now)
        elif now - first[1] >= PENDING_FOR:
            return "quiet"
        time.sleep(3)


def take() -> dict:
    """Answer here: hold the bot now; the holder sees a fight and stands by."""
    global _take
    if config.TOKEN and _role == STANDBY:
        _take = True
        _wake.set()
    return status()


def hand_over() -> dict:
    """Stand by and let the other machine take the bot. Off the poll thread, ending
    its long poll (a confirm) makes it read the hand-over now, not in 30 s."""
    global _hand
    if config.TOKEN and _role == HOLDING:
        _hand = True
        if _poll_thread is not None and threading.get_ident() != _poll_thread:
            _confirm(_offset)
    return status()


def status() -> dict:
    return {
        "role": _role if config.TOKEN else "off",
        "checked": _checked,
        "shared": _shared,
        "since": _since,
        "other": _other,
        "other_lately": bool(_other and time.time() - _other < SEEN_LATELY),
        "handing": _role == STANDBY and _say == "back",
        "refused": _refused,
        "webhook": _webhook,
        "name": _name(),
    }


def machine_text() -> "tuple[str, dict | None]":
    """/machine: which machine answers here, and a way to hand it to the other."""
    name = _name()
    if not _shared:
        return f"📡 {name} answers this chat. No other machine has used this bot.", None
    if not (_other and time.time() - _other < SEEN_LATELY):
        seen = f" since {_ago(_other)}" if _other else ""
        return (f"📡 {name} answers this chat. Your other machine with this bot hasn't been seen{seen}, "
                "so there's nobody to hand it to."), None
    return (f"📡 {name} answers this chat. Another machine with this bot stands by.",
            {"inline_keyboard": [[{"text": "Hand over to it", "callback_data": "tgh:hand"}]]})


def handed_text() -> str:
    return (f"📡 Handing over. Your other machine answers here within about a minute and says so. "
            f"If none does, {_name()} takes it back.")
