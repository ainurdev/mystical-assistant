"""Deferred auto-resume for turns the API killed — two waits, one parking lot.

The runner's immediate crash auto-resume is right for a Claude that died
locally, but wrong for both API-side deaths, so it defers the session here:

  - Usage limit (5-hour / weekly / per-model window): resuming before the
    window resets can only fail again, so the wait is the reset time read
    from the OAuth usage endpoint (bridge/usage.py).
  - Transient server error (500/529/"Server error mid-response", and the
    server-side 429 that isn't a usage limit) or a lost connection (no DNS, a
    dropped one, a laptop gone to sleep): a retry can plausibly work,
    so the first one is immediate and each repeat waits longer
    (SERVER_BACKOFF: 1m → 30m) instead of hammering the API and stuffing
    the session transcript with dead turns.

With no network at all nothing is resumed, whichever it waits for: the turn
would die the same way and spend a try. _fire looks for the API's name first
(online()), and again every OFFLINE_LOOK until it is found.

A third API death is not a wait at all: a 429 whose body says
credits_required (rate_limit_event's errorCode, or the CLI's "usage credits
required" text) needs purchased credits, and no reset brings it back, so it is
never parked. The session is listed in credits_blocked() instead, which the
status map reads as NEEDS YOU, until a new turn starts on it or you leave it.
A plain limit's park takes the exact reset from the event's resetsAt when the
runner has one, and reads the meter only when it doesn't.

Deferred sessions are remembered (persisted next to the DB as
limit_resume.json, so a bridge restart during the wait loses nothing) and one
timer is armed for the earliest due entry; when it fires, every session whose
wait is up resumes with a nudge, and it is armed again for the rest. A resume
that dies the same way lands right back here — self-healing, capped per session
at MAX_TRIES for a limit and at the length of SERVER_BACKOFF for a server error.
At least every LOOK, those still waiting for a limit go to the ladder again
(bridge/ladder.py): another login may have room long before their own does.
"""

import json
import os
import re
import socket
import sys
import threading
import time

from bridge import accounts, config, state, usage

RESET_BUFFER = 90.0     # fire a bit after the advertised reset
RETRY_UNKNOWN = 1800.0  # reset time unknown (stale/absent usage data): probe again
MAX_TRIES = 12          # consecutive limit-deferred resumes per session before giving up
LOOK = 1800.0           # the timer's longest sleep: another login may have room by then

# Waits before the 1st…6th retry of a server-error turn; running out = give up.
SERVER_BACKOFF = (0.0, 60.0, 300.0, 600.0, 900.0, 1800.0)

API_HOST = "api.anthropic.com"
OFFLINE_LOOK = 60.0     # no network: look again this often

NUDGE = (
    "⏮ Your previous turn was cut off because the Claude usage limit was "
    "reached — not by the user. The limit has reset. Review your recent "
    "transcript and continue exactly where you left off; finish the task "
    "you were doing. Don't start over.")

SERVER_NUDGE = (
    "⏮ Your previous turn was cut off by a transient Claude API error — not "
    "by the user. Review your recent transcript and continue exactly where "
    "you left off; finish the task you were doing. Don't start over.")

# Turn-death texts that mean "account usage window exhausted": the API/CLI's
# "usage limit reached" (old CLIs appended "|<epoch>") and the newer
# "You've hit your <session|weekly|Opus|Sonnet|Fable 5> limit · resets 3pm"
# family. Deliberately NOT matched: transient server 429s ("...(not your
# usage limit)") and spend caps / usage credits — waiting for the window
# reset won't clear those.
_LIMIT_RE = re.compile(
    r"usage limit reached"
    r"|you've (?:hit|reached) your (?:usage|session|weekly|opus|sonnet"
    r"|fable[\w .]*?|org's monthly usage) limit",
    re.IGNORECASE)


def is_limit_error(text: "str | None") -> bool:
    t = text or ""
    if "not your usage limit" in t.lower():
        return False
    return bool(_LIMIT_RE.search(t))


_MODEL_LIMIT_RE = re.compile(r"you've (?:hit|reached) your (opus|sonnet|fable)\b", re.IGNORECASE)


def limit_model(text: "str | None") -> "str | None":
    """The model whose own weekly cap a limit death names ("You've hit your
    Fable limit"), as config.MODELS_LOW_TO_HIGH spells it; None for a window
    every model shares. Other logins can be out of that cap too."""
    m = _MODEL_LIMIT_RE.search(text or "")
    return m.group(1).lower() if m else None


# Turn-death texts that mean "the API failed on its side, transiently": the
# CLI's "API Error: <5xx>" family, its prose variants, and the server-side 429
# that is explicitly not a usage limit (backing off is the whole point there).
# Not matched: auth/quota failures and anything a plain retry can't fix.
_SERVER_RE = re.compile(
    r"api error:\s*(?:5\d\d|server error)"
    r"|internal server error"
    r"|\boverloaded\b"
    r"|temporarily limiting requests",
    re.IGNORECASE)


# Turn-death texts that mean "the way to the API was lost": the CLI's own (2.1.340), all after
# "API Error: ". Not matched: a certificate or a proxy sign-in ("Unable to connect to API: …"),
# which someone has to fix.
_CONNECTION_RE = re.compile(
    r"api error:\s*(?:can't reach the api server|no internet route|no response from api|request timed out"
    r"|connection (?:error|refused|dropped|lost|closed)|unable to connect to api(?!:)"
    r"|the response stopped arriving|part of the response never arrived|your computer went to sleep)",
    re.IGNORECASE)


def is_connection_error(text: "str | None") -> bool:
    return bool(_CONNECTION_RE.search(text or ""))


_CREDITS = re.compile(r"usage credits required|requires? usage credits|out of extra usage|out of credits", re.I)


def is_credits_error(text: "str | None") -> bool:
    """The death a reset can't fix: the request needs purchased usage credits
    (1M context, a model billed to credits, extra usage used up). The text half
    of the test; the runner checks rate_limit_event's errorCode first."""
    return bool(text and _CREDITS.search(text))


def is_server_error(text: "str | None") -> bool:
    return bool(_SERVER_RE.search(text or ""))


# Turn-death texts that mean "the request didn't fit the context window". Unlike
# the two above this is not a wait: no reset clears it and a resume resends the
# same too-long transcript, so it gets no defer() counterpart — the caller stops
# and hands it back to the user.
_CONTEXT_RE = re.compile(
    r"prompt is too long"
    r"|input length and .{0,40}exceed context limit"
    r"|context (?:window|length) exceeded",
    re.IGNORECASE)


def is_context_error(text: "str | None") -> bool:
    return bool(_CONTEXT_RE.search(text or ""))


# The API turning away a CLI older than the model (2026-09-22: "Claude Code
# 2.1.263 does not support this model; version 2.1.280 or newer is required").
# It can arrive as a failed auto-compaction, "Prompt is too long · automatic
# compaction failed: API Error: 400 …", so callers ask this before
# is_context_error. Neither a wait nor a retry: only `claude update` clears it.
def is_outdated_error(text: "str | None") -> bool:
    return "does not support this model" in (text or "")


# Turn-death texts that mean "the login behind this turn is dead". Also not a
# wait: no reset and no retry clears it — only a fresh sign-in does — so like
# the context error it gets no defer() counterpart. The caller stops and hands
# back a way to sign in (bridge/runner.py's _auth_stop).
_AUTH_RE = re.compile(
    r"failed to authenticate"
    r"|oauth (?:session|token) (?:expired|revoked)"
    r"|invalid api key"
    r"|authentication[ _]error"
    r"|please run /login",
    re.IGNORECASE)


def is_auth_error(text: "str | None") -> bool:
    return bool(_AUTH_RE.search(text or ""))


def wait_str(epoch: float) -> str:
    s = max(0.0, epoch - time.time())
    return "now" if s < 30 else f"in {round(s / 60)} min"


def _reset_epoch(now: float, slot: "int | None" = None) -> "float | None":
    """Latest reset among exhausted usage windows (a weekly at 100% makes the
    5-hour reset pointless). None when nothing reads as exhausted — e.g. the
    60s usage cache hasn't caught up yet — and the caller probes instead.

    Read for the account the dying turn ran on: waiting out slot 1's window is
    the wrong answer for a session that was running on slot 2."""
    data = usage.get_usage(accounts.credentials_path(slot))
    out = None
    for b in (data.get("five_hour"), data.get("seven_day")):
        if not b or (b.get("percent") or 0) < 99:
            continue
        ts = usage.resets_epoch(b.get("resets_at"))
        if ts and ts > now and (out is None or ts > out):
            out = ts
    return out


def when_str(epoch: float) -> str:
    fmt = "%a %H:%M" if epoch - time.time() > 86400 else "%H:%M"
    return time.strftime(fmt, time.localtime(epoch))


def when_tg(epoch: float) -> str:
    """when_str for a Telegram message: a date entity, so the phone shows it in
    its own clock (it may not be where the bridge is)."""
    fmt = "wt" if epoch - time.time() > 86400 else "t"
    return f'<tg-time unix="{int(epoch)}" format="{fmt}">{when_str(epoch)}</tg-time>'


_lock = threading.Lock()
_pending: dict = {}       # session_id -> {chat_id, cwd, model, effort, tries, since, at, kind}
_last_tries: dict = {}    # session_id -> tries carried across a fire (episode memory)
_timer: "threading.Timer | None" = None
_fire_at: "float | None" = None
_offline = False          # the last look found no network


def _path() -> str:
    return os.path.join(os.path.dirname(config.BRIDGE_DB), "limit_resume.json")


def _save_locked() -> None:
    try:
        with open(_path(), "w") as f:
            json.dump(_pending, f, indent=2)
    except OSError as e:
        print(f"[limits] persist failed: {e}", file=sys.stderr)


def _arm_locked(target: float) -> None:
    global _timer, _fire_at
    target = min(target, time.time() + LOOK)
    if _timer is not None and _fire_at is not None and _fire_at <= target:
        return
    if _timer is not None:
        _timer.cancel()
    _fire_at = target
    _timer = threading.Timer(max(1.0, target - time.time()), _fire)
    _timer.daemon = True
    _timer.start()


def note_ok(session_id: str) -> None:
    """A turn completed on this session — its failure episode (if any) is over,
    and so is any park. The turn that just finished IS the resume the park was
    waiting to send (you typed "continue" into a limit-parked session, or ran
    it on another login): left parked, the status map reads "hit limit" on a
    session that is done, and the timer later nudges it into a pointless turn."""
    _last_tries.pop(session_id, None)
    _unpark(session_id)


def parked() -> dict:
    """{session_id: {kind, at, since, slot, offer, why, offline}} for every session waiting on
    a reset or a backoff step. Read-only view for the status map — a parked
    session is alive and coming back, which is neither 'working' nor 'idle' —
    and for the chat's paused card: when it resumes, since when, on which login,
    the other logins the ladder offered (None once answered, or never asked), and
    whether its wait is up and only the network keeps it."""
    now = time.time()
    with _lock:
        return {sid: {"kind": e.get("kind", "limit"), "at": e.get("at", 0.0),
                      "since": e.get("since"), "slot": e.get("slot"),
                      "offer": e.get("offer"), "why": e.get("why"),
                      "offline": _offline and e.get("at", 0.0) <= now + 1}
                for sid, e in _pending.items()}


def offer(session_id: str, rungs: "list | None", why: "str | None" = None) -> bool:
    """Record the logins the ladder offered a parked session (bridge/ladder.py,
    ASK), with why it asks when it could have moved on its own, or clear them
    once you chose to wait. Returns whether it was parked: a session that isn't
    has nothing left to ask about."""
    with _lock:
        e = _pending.get(session_id)
        if e is None:
            return False
        e["offer"] = rungs or None
        e["why"] = why if rungs else None
        e["asked"] = True
        _save_locked()
    return True


def _tries_locked(session_id: str) -> int:
    prev = _pending.get(session_id)
    return (prev["tries"] if prev else _last_tries.pop(session_id, 0)) + 1


def _park_locked(session_id: str, chat_id: int, cwd, model, effort,
                 tries: int, at: float, kind: str,
                 slot: "int | None" = None, out_of: "str | None" = None,
                 default_model: "str | None" = None, cause: "str | None" = None) -> None:
    _pending[session_id] = {"chat_id": chat_id, "cwd": cwd, "model": model,
                            "effort": effort, "tries": tries, "since": time.time(),
                            "at": at, "kind": kind, "slot": slot, "out_of": out_of,
                            "default_model": default_model,
                            **({"cause": cause} if cause else {})}     # the very turn that waits (run_target.exact)
    _save_locked()
    _arm_locked(at)


def defer(session_id: str, chat_id: int, cwd: "str | None",
          model: "str | None" = None, effort: "str | None" = None,
          slot: "int | None" = None, reset_at: "float | None" = None,
          out_of: "str | None" = None, default_model: "str | None" = None, cause: "str | None" = None):
    """Park a limit-killed session for resume at reset. Returns (fire_at, first)
    — first is True on the episode's first defer (callers notify only then) —
    or None when the session exhausted MAX_TRIES (caller reports a plain error).
    reset_at is the reset Claude Code reported with the refusal (epoch s); the
    meter is read only without one. out_of, default_model: the ladder's, for a later look."""
    now = time.time()
    with _lock:
        tries = _tries_locked(session_id)
        if tries > MAX_TRIES:
            return None
        reset = reset_at if reset_at and reset_at > now else _reset_epoch(now, slot)
        target = (reset + RESET_BUFFER) if reset else (now + RETRY_UNKNOWN)
        _park_locked(session_id, chat_id, cwd, model, effort, tries, target,
                     "limit", slot, out_of, default_model, cause)
    return target, tries == 1


def defer_server(session_id: str, chat_id: int, cwd: "str | None",
                 model: "str | None" = None, effort: "str | None" = None,
                 slot: "int | None" = None, cause: "str | None" = None):
    """Park a session killed by a transient API error or a lost connection for its next backoff step.
    Returns (fire_at, attempt) — attempt 1 fires immediately — or None once the
    ladder is exhausted (caller reports a plain error)."""
    now = time.time()
    with _lock:
        tries = _tries_locked(session_id)
        if tries > len(SERVER_BACKOFF):
            return None
        target = now + SERVER_BACKOFF[tries - 1]
        _park_locked(session_id, chat_id, cwd, model, effort, tries, target,
                     "server", slot, cause=cause)
    return target, tries


# shortcut: in memory, so a restart forgets the NEEDS YOU row (the turn's card
# still says it); persist it beside limit_resume.json if that ever matters.
_credits: dict = {}       # session_id -> {slot, at, buy}


def block_credits(session_id: str, slot: "int | None", buy: "bool | None") -> None:
    """The session stopped on credits_required: yours to unblock, not a wait."""
    with _lock:
        _credits[session_id] = {"slot": slot, "at": time.time(), "buy": buy}


def clear_credits(session_id: str) -> bool:
    """A new turn started on it, or you left it. Returns whether it was blocked."""
    with _lock:
        return _credits.pop(session_id, None) is not None


def credits_blocked() -> dict:
    with _lock:
        return {sid: dict(c) for sid, c in _credits.items()}


def parked_entry(session_id: str) -> "dict | None":
    with _lock:
        e = _pending.get(session_id)
        return dict(e) if e else None


def cancel(session_id: str, before: "float | None" = None) -> bool:
    """Unpark a session because something else took the work (a fallback-ladder
    rung), or its Butler task was cancelled (bridge/wakes.py: only what was parked up to
    `before`). Returns whether it was parked. Taking a rung counts as the episode
    ending, so the try-count is cleared too."""
    had = _unpark(session_id, before)
    if had:
        _last_tries.pop(session_id, None)
    return had


def _unpark(session_id: str, before: "float | None" = None) -> bool:
    with _lock:
        e = _pending.get(session_id)
        had = e is not None and (before is None or (e.get("since") or 0) <= before)
        if had:
            _pending.pop(session_id)
            _save_locked()
            if _pending:
                _arm_locked(min(e.get("at", time.time())
                                for e in _pending.values()))
    return had


def online() -> bool:
    """Whether this machine finds the API's name. 47 of the 56 turns one laptop lost to its
    connection (2026-10-20 to 12-17) died of exactly that.
    shortcut: HTTPS_PROXY is read off the bridge's own environment; where only Claude's settings
    name the proxy and nothing here resolves the API, parked chats would wait for good. Read
    the settings' env too if one ever does."""
    if os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy"):
        return True                        # the proxy looks it up
    try:
        socket.getaddrinfo(API_HOST, 443)
        return True
    except OSError:
        return False


def _fire(run=None, notify=None) -> None:
    """Resume the deferred sessions whose own wait is up, re-arming for any left.
    One lost connection used to bring back every session that waited for a limit
    too: each died on it again, and after MAX_TRIES it was given up before its
    reset. Those only look for another login. run/notify are injectable for tests."""
    global _timer, _fire_at, _offline
    _offline = bool(_pending) and not online()      # outside the lock: a lookup can take seconds
    if state.shutting_down:                         # after it: a stop can come meanwhile
        # The run would be refused and read as "the user moved on", dropping the
        # park. Left pending (and on disk), boot() re-arms it after the restart.
        return
    now = time.time()
    if _offline:
        with _lock:
            _timer = _fire_at = None
            if _pending:
                _arm_locked(now + OFFLINE_LOOK)
        return
    with _lock:
        _timer = None
        _fire_at = None
        entries = {k: v for k, v in _pending.items() if v.get("at", 0) <= now + 1}
        for k in entries:
            _pending.pop(k, None)
        waiting = {k: dict(v) for k, v in _pending.items() if v.get("kind", "limit") == "limit"}
        _save_locked()
        if _pending:
            _arm_locked(min(e.get("at", now) for e in _pending.values()))
    if not entries and not waiting:
        return
    from bridge import ladder, profiles, run_target, runner, store, wakes   # lazy: runner imports limits
    if run is None:
        run = runner.start_streaming_job
    if notify is None:
        from bridge import telegram
        notify = telegram.send
    for sid, e in entries.items():
        if not config.is_owner(e.get("chat_id")) or wakes.cut_since(sid, e.get("since")):
            continue
        _last_tries[sid] = e.get("tries", 1)
        server = e.get("kind") == "server"
        # The login it was parked on, unless the chat was moved to another meanwhile.
        slot, _ = profiles.resume_login(store.get_session(sid), e.get("slot"))
        try:
            # Asked here too: a turn of yours that only waits for its build would give way to this one.
            job = None if state.is_running(sid) else run(
                e["chat_id"], SERVER_NUDGE if server else NUDGE, [],
                project=e.get("cwd"), session_id=sid,
                model=e.get("model"), effort=e.get("effort"),
                account_slot=slot, **({"cause": e["cause"]} if e.get("cause") else {}))
        except Exception as ex:  # noqa: BLE001
            print(f"[limits] resume failed for {sid}: {ex}", file=sys.stderr)
            continue
        if job is None:
            note_ok(sid)     # session already running — the user moved on
            continue
        if wakes.undo(sid, e.get("since"), job=job):
            continue         # its task was cancelled while this started it
        if run_target.not_resumed(job):
            continue         # its turn says why
        if not server and e.get("tries", 1) <= 1:
            # Server-error retries announced their wait at defer time, and
            # re-probes resume silently; the normal turn-done ping lands when
            # one finally completes. telegram_ok() carries NOTIFY_ENABLE.
            from bridge import notices      # lazy, like runner above
            notices.emit("resumed", sid, body="The usage limit reset. Resuming.")
            try:
                if notices.telegram_ok("resumed"):
                    notify(e["chat_id"], "🔄 Usage limit reset — resuming your session.", silent=True)
            except Exception:  # noqa: BLE001
                pass
    for sid, e in waiting.items():
        sess = store.get_session(sid)
        if not sess or sess.get("archived") or not config.is_owner(e.get("chat_id")) or wakes.cut_since(sid, e.get("since")):
            continue
        if e.get("cause"):
            continue         # held to its settings (bridge/only_if.py): it waits for its own login
        try:
            if ladder.escalate(sess, e["chat_id"], dead_slot=e.get("slot"), model=e.get("model"),
                               effort=e.get("effort"), out_of=e.get("out_of"), waiting=e, run=run, notify=notify):
                wakes.undo(sid, e.get("since"), job=runner.live_job(sid))     # as above: cancelled while this moved it
        except Exception as ex:  # noqa: BLE001
            print(f"[limits] no look at another login for {sid}: {ex}", file=sys.stderr)


def boot() -> None:
    """Re-arm after a bridge restart: each persisted session keeps the due time it
    was parked with, and one whose time came meanwhile goes shortly."""
    try:
        with open(_path()) as f:
            data = json.load(f)
    except (OSError, ValueError):
        return
    if not isinstance(data, dict) or not data:
        return
    from bridge import wakes
    now = time.time()
    with _lock:
        for sid, e in data.items():
            if not isinstance(e, dict) or wakes.cut_since(sid, e.get("since")):
                continue
            e["at"] = max(now + 5.0, e.get("at") or 0.0)
            _pending.setdefault(sid, e)
        if not _pending:
            return
        _save_locked()
        _arm_locked(min(e["at"] for e in _pending.values()))
