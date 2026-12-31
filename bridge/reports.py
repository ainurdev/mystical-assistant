"""Reports: a team install's crashes, sent to the team's one Sentry project
(ADR 0005, .mystical/tickets/speed-and-sentry/SPEC.md ▸ Reports).

The gate is decided once, in boot(), at bridge start: some enabled Rivendell
connection has TEAM_HOST as its API host, MYSTICAL_SENTRY is not "0", and DSN is
set. Anything else and this module stays inert: bridge/_vendor never reaches
sys.path and sentry_sdk is never imported, so another install's paths and prompt
lines cannot leave the machine. A connection added or switched off counts from
the next start, like the spec says; nothing here watches the store.

Why only these integrations: logging (a log line can carry chat text) and stdlib
(an http.client breadcrumb carries a URL, and a Telegram URL carries the bot
token) stay off, with everything the SDK would switch on by itself. What is left
catches errors: the excepthook, threads, dedupe, the flush at exit.

Why a scrubber on top of the SDK's own settings: an error message can quote
anything, a token included. _scrub runs on every event in before_send, so one
place decides what leaves. It is deliberately blunt (every string capped, every
breadcrumb dropped): a report is for finding the bug, not for reading the chat.

Slow spots (bridge call, turn start, start-up) are counted here and go as one
warning event every _TALLY_EVERY, not as traces: SDK 3's spans stream on their
own pipeline, which before_send never sees, so they would skip the scrubber and
the caps. One event per slow spot used up the month's reports in three days
(5,032 of the 5,039 of 2026-12-24 to 27), and Sentry drops everything after
that, crashes first of all. So crashes have a cap of their own, and each goes
once a day: one that comes back every minute leaves room for the others. Both
counts are kept in a file beside the database, so a restart sends nothing early
and a bridge that crashes at every start says so once. Not in the database: that
can be what crashed, and one that is locked held up every request that had a
crash to report. Only Sentry's own yes makes a count final (_arrived): without
one a crash may go again after _AGAIN, and slow spots go along with the next.

A bridge call's time is the bridge's own. A read of GitHub through gh, of
Rivendell, of the weather service or of a login's meter through the CLI is as
slow as the network: what a poll can spare is spared by answering from cache
and reading behind, and the first read of a branch or a forced one still waits
by design. Those waits say so (outside()) and leave the request's time; about
110 of the reports of 2026-11-25 and 26 were such reads. A route that is nothing
but a wait (a long poll, an agent's tool call) is in UNTIMED instead.

Sending never waits: capture_* only queues, the SDK's worker thread sends, its
transport times out in _SEND_TIMEOUT, and a dead receiver changes nothing else.
"""

import json
import os
import platform
import re
import sys
import threading
import time
import uuid
from contextlib import contextmanager
from urllib.parse import urlparse

from bridge import config

# Public by design: a DSN can send events, never read them.
DSN = "https://893480e44f6de95f2476eaf5a3fa498d@o4512131753508864.ingest.de.sentry.io/4512696180736080"
TEAM_HOST = "api.rivendell.ainurhq.cloud"
VENDOR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "_vendor")

_SEND_TIMEOUT = 5          # seconds, per send, on the SDK's own thread
_DAY = 86400               # seconds in which the same crash goes once
_AGAIN = 3600              # and once in this many while Sentry hasn't said it has it
_DAY_CAP = 20              # different crashes a day from this side
_CALL_LIMIT = 0.5          # a dashboard request, seconds
_TURN_LIMIT = 2.0          # a turn's start to the CLI's first line, seconds
_TALLY_EVERY = 6 * 3600    # seconds of slow spots in one report
_TALLY_TOP = 20            # the names in one, by the time they took in all
_CAP = 1000                # every string, a message included
_PROMPT_CAP = 120          # a prompt keeps its first line, this long at most

_sdk = None                # sentry_sdk, once the gate said yes
_team: "dict | None" = None
_lock = threading.Lock()
STARTED: "float | None" = None   # time.monotonic() at the main script's first line
_phases: dict = {}         # start-up phase -> seconds since STARTED

# Dashboard routes left untimed, "METHOD /route" prefixes: streams, and routes
# that run long on purpose (a build, a pull or push, a model call, an upload, a
# disk walk). POST /local/run leaves out only its NEW-SESSION GUARD check (_run).
UNTIMED = (
    "GET /local/stream/", "GET /local/ws/",                                   # streams
    "POST /local/live/build", "POST /local/graph/install",
    "POST /local/graph/update", "POST /local/update", "POST /local/claude/update",
    "POST /local/restart", "POST /local/rivendell/devices/setup", "POST /local/projects/create",
    "POST /local/tickets/build", "POST /local/files/format",                  # builds and installs
    "POST /local/git/pull", "POST /local/git/push", "POST /local/git/fetch",
    "POST /local/git/merge", "POST /local/git/update-base", "POST /local/github/pr",
    "POST /local/skills/check", "POST /local/rivendell/test", "POST /local/rivendell/implement",
    "POST /local/acp/test", "POST /local/acp/login",                          # the network
    "GET /local/graph/explain", "POST /local/git/commit-message",             # a model call
    "GET /local/locks/calls",                                                 # a paired hub's long poll
    "POST /local/wait",                                                       # waits by design
    "GET /local/runs/",                                                       # the run API's long poll
    "POST /local/computer/app",                     # Mystical.app's long poll for orders (computer.PULL_WAIT)
    "POST /local/gateway",                 # an agent's tool call: a page drive, a suite, a wait of its own
    "POST /local/server",                                                     # waits for the dev server's URL
    "POST /local/rivendell/team/send",                                        # an upload
    "GET /local/storage",                                                     # a disk walk, on open
    "POST /local/git/worktree",                         # a checkout made, or deleted with its scratch kept
)

_out = threading.local()   # .secs: this thread's waits outside the bridge since the last take


@contextmanager
def outside():
    """Around a wait on something that is not the bridge (the module docstring
    names them): its time leaves the request this thread is answering. Wrap the
    wait itself, once: what runs beside it is the bridge's own work."""
    t = time.monotonic()
    try:
        yield
    finally:
        waited(time.monotonic() - t)


def waited(secs: float) -> None:
    """`secs` of this thread's time went to a wait outside the bridge. outside() says so
    for a wait on this thread; a thread that waited on others' says what they measured
    (accounts.with_meters: the longest of its pool's reads)."""
    _out.secs = getattr(_out, "secs", 0.0) + secs


def take_outside() -> float:
    """This thread's outside() time since the last take, cleared: a request's end takes it."""
    secs, _out.secs = getattr(_out, "secs", 0.0), 0.0
    return secs


def _os() -> str:
    if sys.platform == "darwin":
        return "macos"
    return "wsl" if "microsoft" in platform.release().lower() else "linux"


def _team_connection() -> "dict | None":
    from bridge import rivendell_instances
    return next((i for i in rivendell_instances.raw_instances()
                 if i.get("enable") and urlparse(i.get("api_url") or "").hostname == TEAM_HOST), None)


def boot() -> bool:
    """Decide the gate and, on a team install, start the SDK. Called once,
    after selfupdate.boot() (the release) and envsettings.apply()."""
    global _sdk, _team
    if not DSN or os.environ.get("MYSTICAL_SENTRY") == "0":
        return False
    _team = _team_connection()
    if not _team:
        return False
    # First on the path on purpose: the vendored urllib3/certifi win over any system copies for the whole process.
    sys.path.insert(0, VENDOR)
    try:
        import sentry_sdk
        from sentry_sdk.integrations.atexit import AtexitIntegration
        from sentry_sdk.integrations.dedupe import DedupeIntegration
        from sentry_sdk.integrations.excepthook import ExcepthookIntegration
        from sentry_sdk.integrations.threading import ThreadingIntegration
        from sentry_sdk.transport import HttpTransport
        from bridge import selfupdate

        class Transport(HttpTransport):
            TIMEOUT = _SEND_TIMEOUT

            def _handle_response(self, response, envelope):
                super()._handle_response(response, envelope)
                if response.status < 300:
                    _arrived(envelope.get_event())

        sentry_sdk.init(
            dsn=DSN,
            release=selfupdate.BOOT_HEAD or None,
            default_integrations=False,
            auto_enabling_integrations=False,
            integrations=[ExcepthookIntegration(), ThreadingIntegration(), DedupeIntegration(), AtexitIntegration()],
            data_collection={"user_info": False, "stack_frame_variables": False, "http_bodies": []},
            max_request_body_size="never",
            auto_session_tracking=False,
            send_client_reports=False,
            before_send=_before_send,
            before_breadcrumb=lambda crumb, hint: None,
            transport=Transport,
            shutdown_timeout=2,
        )
    except Exception as e:  # noqa: BLE001 - reporting must never stop the bridge from starting
        sys.path.remove(VENDOR)
        print(f"reports: off, the Sentry SDK did not start: {type(e).__name__}: {e}", file=sys.stderr)
        return False
    _sdk = sentry_sdk
    return True


def on() -> bool:
    return _sdk is not None


def status() -> dict:
    """GET /local/reports: what the page needs to start its own half."""
    if not on():
        return {"on": False}
    return {"on": True, "dsn": DSN, "user": _team.get("name") or "", "os": _os()}


# ---------------------------------------------------------------------------
# Crashes
# ---------------------------------------------------------------------------

_ID = re.compile(r"^(?:\d+|(?=[\w-]*\d)[\w-]{6,})$")


def route(path: str) -> str:
    """A request path as a pattern: the query gone, every id-like segment ':id'."""
    return "/".join(":id" if _ID.match(seg) else seg for seg in urlparse(path).path.split("/"))


def request_crash(surface: str, method: str, path: str, exc: BaseException) -> None:
    """A dashboard or Mini App request raised past its handler."""
    if on():
        _sdk.capture_exception(exc, tags={"route": f"{method} {route(path)}", "surface": surface})


def turn_ended(job) -> None:
    """At an error turn's end: a report when its outcome is CRASHED. Judged off
    the job, not the store, whose events are still being journaled."""
    if not (on() and job.store_session_id):
        return
    try:
        _turn_crash(job)
    except Exception as e:  # noqa: BLE001 - a report never breaks the runner's finally
        _sdk.capture_exception(e)


def _turn_crash(job) -> None:
    from bridge import outcomes
    errors = [e.get("message") or "" for e in list(job.events) if e.get("type") == "error"]
    turn = {"status": "error", "elapsed": job.elapsed, "cost": job.cost, "runtime": job.runtime}
    if (outcomes.outcome(turn, {"errors": errors, "result_text": job.result}) or {}).get("code") != "crashed":
        return
    _sdk.capture_message(
        "turn crashed: " + next((m for m in reversed(errors) if m.strip()), job.result or ""),
        level="error",
        tags={"surface": "turn"},
        contexts={"turn": _turn_context(job)},
    )


def _turn_context(job) -> dict:
    """The session's details a turn's report carries."""
    from bridge import paths, store
    t = store.last_turn(job.store_session_id) or {}
    sess = store.get_session(job.store_session_id) or {}
    flow = paths.get(job.store_session_id) or {}
    return {
        "session": job.store_session_id, "project": sess.get("project"),
        "account": job.runtime or (f"claude:{job.account_slot}" if job.account_slot else "default"),
        "model": job.model, "flow": flow.get("path"), "step": (flow.get("next") or {}).get("station"),
        "prompt": (t.get("prompt") or "") if t.get("id") == job.id else "",
    }


# ---------------------------------------------------------------------------
# The counts, kept over a restart
# ---------------------------------------------------------------------------

def _path() -> str:
    return os.path.join(os.path.dirname(config.BRIDGE_DB), "reports.json")


def _kept() -> dict:
    """`tally`: the slow spots since the last report. `due`: that report, until it arrived.
    `crashes`: [when, _key, whether it arrived] of the last day's."""
    try:
        with open(_path(), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def _keep(kept: dict) -> None:
    tmp = _path() + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(kept, f)
    os.replace(tmp, _path())


def _arrived(event: dict) -> None:
    """Sentry has this report. Not told so (no network, a refusal, an answer after _SEND_TIMEOUT, a
    bridge that ended first), it can't be taken as sent, nor as unsent: Sentry may have it."""
    key = _key(event)
    with _lock:
        kept = _kept()
        if (kept.get("due") or {}).get("id") == event.get("event_id"):
            kept["due"] = None
        kept["crashes"] = [[at, k, there or k == key] for at, k, there in kept.get("crashes") or []]
        _keep(kept)


# ---------------------------------------------------------------------------
# Slow spots
# ---------------------------------------------------------------------------

def _add(spots: dict, name: str, n: int, worst: int, total: int, detail: dict) -> None:
    n0, worst0, total0, detail0 = spots.get(name) or (0, -1, 0, {})
    spots[name] = [n0 + n, max(worst0, worst), total0 + total, detail if worst > worst0 else detail0]


def _slow(name: str, secs: float, **detail) -> None:
    """Count one, by name and build: how many, the worst and the sum in ms, the worst one's
    detail. The first once the count is old enough sends what came before it."""
    from bridge import selfupdate
    name, ms, now, due = f"{name} @{selfupdate.BOOT_HEAD[:7]}", round(secs * 1000), time.time(), None
    try:
        with _lock:
            kept = _kept()
            tally = kept.get("tally")
            if tally and abs(now - tally["since"]) >= _TALLY_EVERY:      # abs: or a clock set back holds it up
                since, spots, tally = tally["since"], tally["spots"], None
                if late := kept.get("due"):      # the last one never arrived: it goes along
                    since = late["since"]
                    for n, spot in late["spots"].items():
                        _add(spots, n, *spot)
                top = sorted(spots.items(), key=lambda s: -s[1][2])[:_TALLY_TOP]
                kept["due"] = due = {"id": uuid.uuid4().hex, "since": since, "names": len(spots), "spots": dict(top)}
            tally = tally or {"since": now, "spots": {}}
            _add(tally["spots"], name, 1, ms, ms, detail)
            _keep({**kept, "tally": tally})      # before the send: one that can't be saved isn't sent again and again
        if due:
            _send_tally(due, now)
    except Exception as e:  # noqa: BLE001 - counting never breaks the request or the turn it counts
        print(f"reports: a slow spot wasn't counted: {type(e).__name__}: {e}", file=sys.stderr)


def _send_tally(due: dict, now: float) -> None:
    _sdk.capture_event({
        "event_id": due["id"], "message": "slow spots: bridge", "fingerprint": ["slow spots: bridge"], "level": "warning",
        "tags": {"kind": "slow spot"},
        # one line each: Sentry cuts a context's objects off three levels down
        "contexts": {"slow": {"hours": round((now - due["since"]) / 3600, 1), "names": due["names"], "spots": [
            f"{name}: {n} time{'s' * (n > 1)}, worst {worst} ms, average {round(total / n)} ms {json.dumps(detail)[:150]}"
            for name, (n, worst, total, detail) in due["spots"].items()]}},
    })


def bridge_call(method: str, path: str, status, secs: float) -> None:
    """A dashboard request, from its first line read to its answer written."""
    name = f"{method} {route(path)}"
    if name == "GET /local/sessions" and "first session list" not in _phases:
        phase("first session list")
    if on() and secs > _CALL_LIMIT and not name.startswith(UNTIMED):
        _slow(f"bridge call: {name}", secs, status=status)


def turn_start(job, secs: float) -> None:
    """A turn's start, after any wait for the session's previous turn, to the
    CLI's first line; job.boot is still what it waited on last."""
    if on() and secs > _TURN_LIMIT:
        _slow("turn start", secs, waited_on=job.boot)


_PHASES = ("imports", "store", "servers listening", "first session list")


def phase(name: str) -> None:
    """A start-up phase done. Once all four are in, `start-up: bridge` is counted,
    on every start. In any order: the page can ask for the session list while the
    Mini App's tunnel still holds up "servers listening"."""
    with _lock:
        if STARTED is None or name in _phases:
            return
        _phases[name] = round(time.monotonic() - STARTED, 3)
        done = len(_phases) == len(_PHASES)
    if done and on():
        _slow("start-up: bridge", max(_phases.values()), phases=dict(_phases))


# ---------------------------------------------------------------------------
# What leaves: scrub, stamp, cap
# ---------------------------------------------------------------------------

_FILTERED = "[Filtered]"
_SHAPES = [
    (re.compile(r"sk-ant-[\w-]+"), _FILTERED),
    (re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,})"), _FILTERED),
    (re.compile(r"\bBearer\s+[\w.~+/=-]+", re.I), "Bearer " + _FILTERED),
    (re.compile(r"\bbot\d+:[\w-]+"), "bot" + _FILTERED),
]
_QUERY = re.compile(r"(\b[a-z][a-z0-9+.-]*://[^\s?#\"'<>]*)\?[^\s#\"'<>]*", re.I)
_SECRET_ENV = re.compile(r"(?:KEY|TOKEN|SECRET|PASSWORD)$")


def _secrets() -> list:
    """Every secret the bridge holds, longest first so a longer one that holds
    a shorter one goes whole. Claude logins' OAuth tokens are read from the
    Keychain only on demand, so they are caught by their sk-ant- shape instead."""
    from bridge import dictation, rivendell_instances
    held = {*dictation.secrets(), config.DASH_TOKEN, config.TOKEN, config.RIVENDELL_TOKEN}
    held |= {i.get("token") for i in rivendell_instances.raw_instances()}
    held |= {v for k, v in os.environ.items() if _SECRET_ENV.search(k)}
    return sorted((s for s in held if s and len(s) >= 8), key=len, reverse=True)


def _text(s: str, key: str, held: list) -> str:
    for sec in held:
        s = s.replace(sec, _FILTERED)
    for rx, sub in _SHAPES:
        s = rx.sub(sub, s)
    s = _QUERY.sub(r"\1", s)
    if key == "prompt":
        return s.split("\n", 1)[0][:_PROMPT_CAP]
    return s[:_CAP]


def _scrub(v, held: list, key: str = ""):
    if isinstance(v, dict):
        return {k: _scrub(x, held, k) for k, x in v.items() if k not in ("vars", "breadcrumbs")}
    if isinstance(v, (list, tuple)):
        return [_scrub(x, held, key) for x in v]
    if isinstance(v, str):
        return _text(v, key, held)
    return v


_VARIES = re.compile(r"(?=\S*\d)\S{4,}")   # a request's id, a path, a time; a status or an exit code is shorter


def _key(event: dict) -> str:
    """What makes two crashes the same: the exception's type and the last line of the
    bridge's own it came through (the standard library raises for many callers from one
    line), else the message without what is new in it each time."""
    if vals := (event.get("exception") or {}).get("values"):
        frames = (vals[-1].get("stacktrace") or {}).get("frames") or [{}]
        top = next((f for f in reversed(frames) if f.get("in_app")), frames[-1])
        return f"{vals[-1].get('type')}@{top.get('abs_path') or top.get('filename')}:{top.get('lineno')}"
    return _VARIES.sub("#", str((event.get("logentry") or {}).get("message") or event.get("message")))


def _allowed(key: str) -> bool:
    """Whether a crash is under the caps, and counted. One that can't be counted (a full
    disk) isn't sent: a bridge that crashes on that would send it at every start."""
    now = time.time()
    with _lock:
        kept = _kept()
        sent = [s for s in kept.get("crashes") or [] if abs(now - s[0]) < (_DAY if s[2] else _AGAIN)]
        if len(sent) >= _DAY_CAP or any(s[1] == key for s in sent):
            return False
        try:
            _keep({**kept, "crashes": [*sent, [now, key, False]]})
        except OSError:
            return False
        return True


def _before_send(event: dict, hint) -> "dict | None":
    event = _scrub(event, _secrets())      # first: _key is read off what leaves, here and in _arrived
    if (event.get("tags") or {}).get("kind") != "slow spot" and not _allowed(_key(event)):
        return None
    event["tags"] = {**(event.get("tags") or {}), "side": "bridge", "os": _os()}
    event["user"] = {"username": _team.get("name") or ""}
    return event
