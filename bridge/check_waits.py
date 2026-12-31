"""run_checks' lifecycle: a record of each check, and which chats ended their turn only to wait for them.

Why. run_checks answers "still running" after a while and sends the verdict later. Nothing
recorded that, so a Butler's task that stopped only for its test results read as stopped: the
Butler took a turn to review unfinished work, then another for the verdict (2026-12-24). And a
restart lost the verdict without a word.

Two things are kept here, and they are not the same:
  checks  every check, by id: queued (start), running (began), then exactly one of passed,
          failed, lost (no verdict: a restart cut it, or it couldn't run) or cancelled (its task was
          cancelled). finish() makes that last step once, so a second completion does nothing.
          Between start() and began() no process exists: whatever a check has to wait for before it
          may run (a free slot, say) goes there, and began() answers False when it was cancelled
          meanwhile. One that ends inside its own tool call is answered there (answered()); one
          that outlasts it is handed to the chat (defer()), and only those can be waited for.
  waits   a chat that said, with wait_for kind=checks and those ids, that nothing is left for it
          to do until they end. A running check alone never means that: an agent may well carry
          on beside it, or end its turn with something to say. Its words are never read for it.

The verdict always goes to the chat itself, as before: into its running turn, else as its next
turn. One of a turn that a paired device's message started goes into that turn only, or is its own next
one, compared again first (bridge/run_target.py). Refused then, no agent has read it: the record is
`unheard`, with why, and not `delivered`. No restart sends it again; a person's Retry on the queue may.
A turn that starts there ends the wait (the rule of waits.py and timed_waits.py), with one
exception: the turn of a check that passed. A chat that waits on two checks hears the first and still
waits for the second when that turn ends, without saying it again. A check that failed or was lost
ends the whole wait (finish()), and so does anything a person writes, a new turn or into a running one.

`held` marks a chat whose Butler hasn't heard that it stopped, because it was waiting. Butler
(butler.py) reads that to know what it still owes itself: a Stop, a message of yours or a lost
check on a held chat is told at once, where on any other chat it isn't news.

A verdict's turn carries its outcome in who sent it (`mystical:checks-failed`), so a machine that
follows this chat from elsewhere (node_run.adopt) learns it without reading the prompt.

Persisted next to the DB. A check is a child of the bridge and dies with it, so at boot every one
still running is lost, and the chat is told.

Cancelling (cancel()). A cancelled task's checks may finish, but none of them wakes it again:
  the record  is marked `silent`. What the check found is still written on it (`verdict`, `text`) and
              its card still lands in the chat: that is the evidence.
  the queue   gives up a verdict that waits there, and a turn a verdict just started is stopped.
              `_sending` and the queue's own lock are what a cancel waits out, so a verdict on its way
              either sees the mark or is found on the queue.
  the line    one that waits for a slot of its Butler's `tests` leaves it (_out_of_line).
  the rest    of what could wake the chat (timers, CI, other sessions, a usage reset) goes with them: bridge/wakes.py.
  `cuts`      when each chat was cancelled and which turns that stopped. A boot doesn't carry those on
              (recovery.py), and a check one of them starts while it is going down is born cancelled.
Only what came before the cut is silent: a message of yours later, and the checks its turn starts, work
as in any chat. Nothing here kills a check's process (shortcut:): that, and its slot, belong to
whoever owns the process.

Another machine. The checks of a chat that runs there are on record there, so cancel() also asks every
machine the chat ran on (`far`, POST /local/checks/cancel, cancel_from() on that side), whether or not a
turn runs now. It is asked again until it says yes, across restarts, and only its yes counts:
butler.view_task says on the board that it hasn't, with why (offline, refused, an older Mystical). For
an older one the turn a verdict starts is stopped once it is seen here (stops()).
The other side gets how long ago the cancel was, not when: two clocks needn't agree.

Best-effort: nothing here raises into a turn. Stdlib only.
"""

import json
import os
import re
import sys
import threading
import time
import uuid

from bridge import config, store

SENT_BY = "mystical:checks-"      # + the outcome
LABEL = "Waiting for checks"
OPEN = ("queued", "running")
OVER = ("passed", "failed", "lost", "cancelled")
KEEP_S = 24 * 3600                # a finished check stays known this long, for a late wait_for
CUT_KEEP_S = 30 * 24 * 3600       # a cancel, and what another machine answered to it
ASK_S = 15.0                      # a machine that didn't answer is asked again after this, later less often
ASK_MAX_S = 300.0
STOP_TRY_S = 30.0                 # how long a turn whose child isn't up yet is asked to stop

_lock = threading.RLock()
_sending = threading.Lock()       # held while one verdict goes out. Taken before the queue's lock and _lock, never inside
_asking = threading.Lock()        # one round of asking other machines at a time
_timer: "threading.Timer | None" = None


def _blank() -> dict:
    return {"checks": {}, "waits": {}, "held": {}, "cuts": {}, "far": {}}


_d: dict = _blank()
_loaded = False


def _path() -> str:
    return os.path.join(os.path.dirname(config.BRIDGE_DB), "check_waits.json")


def _load() -> None:
    global _loaded
    if _loaded:
        return
    _loaded = True
    try:
        with open(_path(), encoding="utf-8") as f:
            got = json.load(f)
        for k in _d:
            if isinstance(got.get(k), dict):
                _d[k].update(got[k])
    except (OSError, ValueError, AttributeError):
        pass


def _save() -> None:
    old = time.time() - KEEP_S
    for cid in [c for c, r in _d["checks"].items() if (r.get("delivered") or r.get("unheard")) and (r.get("finished") or 0) < old]:
        _d["checks"].pop(cid)
    old = time.time() - CUT_KEEP_S
    for part in ("cuts", "far"):
        for k in [k for k, r in _d[part].items() if r["at"] < old]:
            _d[part].pop(k)
    try:
        tmp = _path() + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(_d, f, indent=2)
        os.replace(tmp, _path())
    except OSError as e:
        print(f"[check_waits] persist: {e}", file=sys.stderr)


# ------- a check ---------------------------------------------------------------------------

def start(s: dict, command: str, turn: "str | None" = None) -> str:
    """Record a check, before its process exists. Its id. `turn`: the turn that starts it."""
    cid = "chk-" + uuid.uuid4().hex[:8]
    with _lock:
        _load()
        r = {"session": s["id"], "command": command, "state": "queued", "started": time.time(), "turn": turn or ""}
        if turn and turn in (_d["cuts"].get(s["id"]) or {}).get("turns", ()):
            _hush(r)        # its task was cancelled, and this turn hasn't stopped yet
        _d["checks"][cid] = r
        _save()
    return cid


def began(cid: str) -> bool:
    """Its process starts now. False: it was cancelled before it could, so don't start it."""
    with _lock:
        _load()
        r = _d["checks"].get(cid)
        if not r or r["state"] != "queued":
            return False
        r.update(state="running", began=time.time())
        waited = r.pop("held_up", None)
        _save()
    if waited:
        _publish(r["session"])
    return True


def wanted(cid: str) -> bool:
    """Is it still to be started? False once it began, or was cancelled before it could."""
    with _lock:
        _load()
        return (_d["checks"].get(cid) or {}).get("state") == "queued"


def queued(cid: str, why: str) -> None:
    """Its process can't start yet: `waiting` for a free slot of its Butler's `tests`, that Butler's machine
    is `unreachable`, or its own wait_until says no: `room`
    (bridge/butler_locks.py). The board says so, not that checks run."""
    with _lock:
        _load()
        r = _d["checks"].get(cid)
        if not r or r["state"] != "queued" or r.get("held_up") == why:
            return
        r["held_up"] = why
        _save()
    _publish(r["session"])


def unstarted(cid: str) -> None:
    """It was taken out of line for good, by a cancel or because its task was closed: nothing ran, so there
    is no verdict to send."""
    with _lock:
        _load()
        r = _d["checks"].get(cid)
        if not r or r["state"] != "queued":
            return
        _hush(r)
        w = _d["waits"].get(r["session"])
        if w and cid in w["ids"]:
            w["ids"].remove(cid)
            if not w["ids"]:
                _d["waits"].pop(r["session"])
        _save()
    _publish(r["session"])


def _publish(sid: str) -> None:
    from bridge import butler
    t = butler.task_of(sid)
    if t:
        butler._publish(t["butler"])  # noqa: SLF001


def defer(cid: str) -> None:
    """Its tool call answers "still running" with this id: the verdict comes as a message."""
    with _lock:
        _load()
        if cid in _d["checks"]:
            _d["checks"][cid]["deferred"] = True
            _save()


def answered(cid: str, outcome: str) -> None:
    """It ended inside its own tool call, whose answer is the verdict: nothing to send."""
    with _lock:
        _load()
        r = _d["checks"].get(cid)
        if r and r["state"] in OPEN:
            r.update(state=outcome, finished=time.time(), delivered=True)
            _save()
        elif r and r.get("silent") and outcome in OVER and r.get("began"):
            r.setdefault("verdict", outcome)
            _save()


def finish(cid: str, outcome: str, text: str) -> bool:
    """A deferred check ended: its one step into OVER, then its verdict goes to its chat. False when it
    was over already (a duplicate, or its task was cancelled: then the result is only kept)."""
    with _lock:
        _load()
        r = _d["checks"].get(cid)
        if r and r["state"] == "cancelled" and "verdict" not in r and outcome in OVER:
            r.update(verdict=outcome, text=text, finished=time.time())
            _save()
            return False
        if not r or r["state"] not in OPEN or outcome not in OVER:
            return False
        r.update(state=outcome, text=text, finished=time.time())
        w = _d["waits"].get(r["session"])
        waited = bool(w and cid in w["ids"])
        if waited:
            w["ids"].remove(cid)
            if outcome != "passed" or not w["ids"]:
                _d["waits"].pop(r["session"])
        _save()
    from bridge import butler
    waited = waited and butler.task_of(r["session"]) is not None
    if waited:
        with _lock:
            if not r.get("silent"):
                hold(r["session"])      # whatever turn comes next, its Butler hasn't heard this
    _deliver(cid)
    if waited:
        # The verdict's own turn tells the Butler when it ends. This is for the one that doesn't
        # start (a paused queue, a refused run): the Butler looks once, and passes over a chat at work.
        butler.checks_over(r["session"])
    return True


def _open(sid: str) -> list:
    return [(c, r) for c, r in _d["checks"].items() if r["session"] == sid and r["state"] in OPEN]


def _deliver(cid: str) -> None:
    """The verdict into the chat's running turn, else onto its queue (persisted there)."""
    from bridge import channel, queue_manager, run_target, runner
    with _sending:
        with _lock:
            r = dict(_d["checks"].get(cid) or {})
            rest = [(c, x) for c, x in _open(r.get("session") or "") if x.get("deferred")]
            awaited = (_d["waits"].get(r.get("session")) or {}).get("ids", ())
        if not r or r.get("delivered") or r.get("unheard") or r["state"] not in ("passed", "failed", "lost"):
            return
        try:
            chat, item = store.get_session(r["session"]), None
            if chat and not chat.get("archived"):
                text, by, cause = r["text"] + _others(rest, awaited), SENT_BY + r["state"], r.get("turn") or ""
                live = runner.live_job(chat["id"])
                # A turn that ended between the look and the write takes nothing: then it is the next turn's.
                if live is None or not run_target.enters(cause, live) or not channel._reach(chat, chat, text, by):  # noqa: SLF001
                    run = uuid.uuid4().hex
                    with _lock:
                        _d["checks"][cid]["run"] = run      # heard() may come before enqueue answers
                    item = queue_manager.enqueue(
                        chat["id"], text=text, prompt=text, images=[], model=None, effort=None, permission_mode=None,
                        width=None, sel=[], surface="wait", chat_id=chat["chat_id"],
                        project=chat.get("cwd") or chat.get("project") or "", sent_by=by, cause=cause,
                        run_job_id=run,
                        sent_why=f"the checks it started {'gave no verdict' if r['state'] == 'lost' else r['state']}")
            with _lock:
                if cid in _d["checks"]:
                    now = _d["checks"][cid]
                    now.update(delivered=not now.get("unheard"), item=item)     # how a cancel finds it on the queue
                    _save()
        except Exception as e:  # noqa: BLE001 — kept undelivered: the next boot sends it
            print(f"[check_waits] deliver {cid}: {e!r}", file=sys.stderr)


def heard(item: str, run: str, why: str) -> None:
    """The queue's turn for a verdict is over. `why`: it was refused before any agent read it."""
    with _lock:
        _load()
        r = next((x for x in _d["checks"].values() if item == x.get("item") or run == x.get("run")), None)
        if r is None or r.get("silent"):
            return
        r["delivered"] = not why
        r.pop("unheard", None)
        if why:
            r["unheard"] = why
        _save()


def _others(rest: list, awaited) -> str:
    """What a verdict says of the chat's other checks: which it still waits for, which it doesn't."""
    def names(rows: list) -> str:
        return ", ".join(f"{c} (`{x['command']}`)" for c, x in rows)
    said = ""
    if still := [x for x in rest if x[0] in awaited]:
        said += (f"\n\nYou still wait for {names(still)}: that wait goes on, so don't call wait_for again. "
                 "Do what this result asks for, if anything, and end your turn. Its result starts your next one.")
    if other := [x for x in rest if x[0] not in awaited]:
        said += f"\n\nStill running: {names(other)}. If that is all you need now, call wait_for with its id."
    return said


# ------- cancelling -------------------------------------------------------------------------

def _hush(r: dict) -> None:
    """No verdict of this check goes out any more. One that is over keeps what it found."""
    if r["state"] in OPEN:
        r.update(state="cancelled", finished=time.time())
    r.update(silent=True, delivered=True)


def cancel(sid: "str | None") -> list:
    """Its task was cancelled: no check of this chat wakes it any more, nor anything else it waited for
    (bridge/wakes.py), here or on a machine it ran on. The ids it silenced here. Never call it holding the queue's lock."""
    if not sid:
        return []
    from bridge import node_run, runner
    turn = getattr(runner.live_job(sid) or runner.stays_up(sid), "id", None)
    ids = _cut(sid, time.time(), [turn] if turn else [], None)
    for node, rsid in node_run.meta(store.get_session(sid))["remote"].items():
        if node and rsid:
            _ask(sid, node, rsid, turn)
    return ids


def cancel_from(sid: str, ago: float, turn: "str | None" = None) -> list:
    """The other side of _ask: a machine that keeps this chat cancelled it `ago` seconds ago, with `turn`
    running here. This may come hours late, after verdicts woke the chat: what those turns started
    goes too, and so for any other wake (bridge/wakes.py). The first turn anything else sent ends it: that is a
    later attempt, and it keeps its own.
    Its checks as they are now."""
    at = time.time() - max(0.0, ago)
    from bridge import runner, wakes
    turns, end = [turn] if turn else [], float("inf")
    for t in store.turns_of(sid):
        if t["started"] <= at or t["id"] == turn:
            continue
        live = getattr(runner.get_job(t["id"]), "events", None)     # ahead of what is stored
        if (not wakes.woke(sid, t)
                or _person_in(live or store.events_of_turn(sid, t["id"]))):
            end = t["started"]
            break
        turns.append(t["id"])
    _cut(sid, at, turns, end)
    job = runner.get_job(turn) if turn else None
    if job is not None and job.store_session_id == sid:
        stop(job)
    for other in (runner.live_job(sid), runner.stays_up(sid)):      # a turn a wake started there that no queue holds
        if other is not None and other is not job and wakes.over(other) and not _person_in(getattr(other, "events", None)):
            stop(other)
    with _lock:
        return [{"id": c, "command": r["command"], "state": r["state"], "verdict": r.get("verdict")}
                for c, r in _d["checks"].items() if r["session"] == sid and r.get("silent")]


def cut(sid: "str | None") -> "dict | None":
    """This chat's cancel: {at, to: what was there up to then is the cancelled attempt's, turns: the ones it
    stopped, kept: the ones somebody wrote into since, waits: what it took away, swept}. bridge/wakes.py reads it."""
    with _lock:
        _load()
        c = _d["cuts"].get(sid)
        return {"to": c["at"], "kept": [], "waits": [], **c} if c else None


def keep(sid: str, took: list) -> None:
    """What a cancel took off the waiting lists and the queue stays on its record: that is the evidence."""
    with _lock:
        c = _d["cuts"].get(sid)
        if c and took:
            c["waits"] = (c.get("waits") or [])[-50:] + took
            _save()


def _sweep(sid: str) -> list:
    """Clear what the cancel on record reaches: its waits, then its wakes on the queue. The jobs of wakes that run."""
    from bridge import wakes
    c = cut(sid)
    if not c:
        return []
    keep(sid, wakes.drop_waits(sid, c["to"]))
    return _withdraw(sid)


def _swept(sid: str) -> None:
    with _lock:
        if sid in _d["cuts"]:
            _d["cuts"][sid]["swept"] = True
            _save()


def _cut(sid: str, at: float, turns: list, before: "float | None") -> list:
    """Silence this chat's checks, those started before `before` (None: all there are), and end its other waits."""
    from bridge import runner

    def mark(first: bool) -> list:
        got = []
        with _lock:
            _load()
            cut = _d["cuts"].setdefault(sid, {"at": at, "turns": []})
            if first:
                if before is None or at > cut["at"] + ASK_S:    # a new cancel, not the same one asked for again
                    cut["kept"] = []
                # Read under the lock: what got on a list before this record is older, what gets on after sees it.
                # A late cancel covers what woke here meanwhile, up to the later attempt.
                cut["to"] = max(cut.get("to") or 0, at, min(time.time(), (before or float("inf")) - 1e-6))
                cut["swept"] = False
            cut["at"] = max(cut["at"], at)
            cut["turns"] = list(dict.fromkeys(cut["turns"] + turns))
            for c, r in _d["checks"].items():
                if r["session"] == sid and not r.get("silent") and (before is None or r["started"] < before):
                    _hush(r)
                    got.append(c)
            w = _d["waits"].get(sid)
            if w and all((_d["checks"].get(i) or {}).get("silent") for i in w["ids"]):
                _d["waits"].pop(sid)
                _d["held"].pop(sid, None)
            elif before is None:
                _d["held"].pop(sid, None)
            _save()
        return got

    ids = mark(True)
    _out_of_line(ids)
    with _sending:                      # a verdict on its way is out now: on the queue, or in a turn
        pass
    for jid in _sweep(sid):
        job = runner.get_job(jid)
        if job is not None and not _person_in(getattr(job, "events", None)):
            turns.append(jid)
            stop(job)
    late = mark(False)                  # what one of those turns started meanwhile
    _out_of_line(late)
    _swept(sid)
    return ids + late


def _out_of_line(ids: list) -> None:
    """One that waits for a slot, or has it and didn't launch, gives it back now, on the machine it is on. One
    that runs keeps its slot until its process ends. After the mark: a check that gets in line meanwhile
    looks at the mark once it is in (butler_locks.check_slot's alive)."""
    from bridge import butler_locks
    for cid in ids:
        try:
            butler_locks.cancel_check(cid)
        except Exception as e:  # noqa: BLE001 — began() still refuses it
            print(f"[check_waits] slot of {cid}: {e!r}", file=sys.stderr)


def _withdraw(sid: str) -> list:
    """Take this chat's silent verdicts, and its other wakes, off the queue. The jobs of those that run already.
    Once a cancel is through (`swept`), only what its turns had sent: a wake you retried since is yours."""
    from bridge import queue_manager, wakes
    with _lock:
        _load()
        cut = dict(_d["cuts"].get(sid) or {"at": 0.0, "turns": []})
        to, took = cut.get("to", cut["at"]), []
        items = {r["item"] for r in _d["checks"].values() if r["session"] == sid and r.get("silent") and r.get("item")}

    def dead(it, turn) -> bool:
        wake = wakes.waiting(it)            # one you rewrote is your message (queue_manager.edit)
        verdict = wake and (it.id in items or str(it.sent_by or "").startswith(SENT_BY))
        early = it.created <= to
        hit = early and turn in cut["turns"] or not cut.get("swept") and (verdict and it.id in items or early and wake)
        if hit and wake and not verdict and it.status == "queued":      # a verdict's words are on its check
            took.append({"kind": "wake", "what": it.text[:500], "then": it.sent_why, "since": it.created})
        return hit
    jobs = queue_manager.get().withdraw(sid, dead)
    keep(sid, took)
    return jobs


def _person_in(events) -> bool:
    """Did a person write into this turn while it ran? Then it is theirs."""
    from bridge import wakes
    return any(e.get("type") == "steer" and wakes.person(e.get("sent_by")) for e in list(events or []))


def stop(job) -> None:
    """Stop a turn, also one whose child isn't up yet: interrupt() can't do that one (runner.Job)."""
    def go(until: float) -> None:
        try:
            if job.interrupt() or getattr(job, "status", "") != "running" or time.time() > until:
                return
        except Exception as e:  # noqa: BLE001
            print(f"[check_waits] stop: {e!r}", file=sys.stderr)
            return
        tm = threading.Timer(0.25, go, args=(until,))
        tm.daemon = True
        tm.start()
    go(time.time() + STOP_TRY_S)


def carried_on(sid: str, turn: str) -> None:
    """Something else than a verdict was sent into a stopped turn whose process lives on: it is a later attempt."""
    with _lock:
        _load()
        cut = _d["cuts"].get(sid)
        if cut and turn not in cut.get("kept", ()):
            cut["turns"] = [t for t in cut["turns"] if t != turn]
            cut["kept"] = (cut.get("kept") or []) + [turn]
            _save()


def cut_turn(t: dict) -> bool:
    """Was this turn, left running by a restart, one of a cancelled attempt? {turn_id, session_id, started}"""
    c = cut(t["session_id"])
    return bool(c) and t["turn_id"] not in c["kept"] and (
        t["turn_id"] in c["turns"] or (t.get("started") or 0) <= c["to"])


def settle() -> None:
    """Boot, before anything runs: a bridge that stopped halfway a cancel finishes it."""
    with _lock:
        _load()
        sids = list(_d["cuts"])
    for sid in sids:
        try:
            if (cut(sid) or {}).get("swept"):
                _withdraw(sid)
            else:
                _sweep(sid)
                _swept(sid)
        except Exception as e:  # noqa: BLE001
            print(f"[check_waits] settle: {e!r}", file=sys.stderr)


# ------- another machine's checks ------------------------------------------------------------

def _ask(sid: str, node: str, rsid: str, job: "str | None") -> None:
    with _lock:
        _load()
        _d["far"][f"{sid}:{node}"] = {"session": sid, "node": node, "remote": rsid, "job": job, "at": time.time(),
                                      "state": "asking", "error": "", "tries": 0, "next": 0.0}
        _save()
    threading.Thread(target=_round, daemon=True, name="checks-cancel").start()


def _round() -> None:
    """Ask every machine that is due, then set the timer for the next one."""
    global _timer
    with _asking:
        with _lock:
            due = [k for k, r in _d["far"].items() if r["state"] != "confirmed" and r["next"] <= time.time()]
        for k in due:
            try:
                _ask_one(k)
            except Exception as e:  # noqa: BLE001 — not an answer: asked again
                print(f"[check_waits] ask {k}: {e!r}", file=sys.stderr)
                with _lock:
                    if k in _d["far"]:
                        _d["far"][k].update(state="unreachable", error=str(e)[:200], next=time.time() + ASK_S)
        with _lock:
            left = [r["next"] for r in _d["far"].values() if r["state"] != "confirmed"]
            if _timer is not None:
                _timer.cancel()
                _timer = None
            if left:
                _timer = threading.Timer(max(1.0, min(left) - time.time()), _round)
                _timer.daemon = True
                _timer.start()


def _ask_one(key: str) -> None:
    from bridge import butler, node_client, runner
    with _lock:
        r = dict(_d["far"].get(key) or {})
    if not r:
        return
    job = runner.get_job(r["job"]) if r.get("job") else None
    turn = getattr(job, "remote_job", None) or r.get("turn")
    said: dict = {"tries": r["tries"] + 1, "turn": turn}
    if job is not None and job.status == "running" and not turn:
        said.update(next=time.time() + 1)       # its turn is on its way there: that id goes along
    else:
        try:
            got = node_client.api(r["node"], "POST", "/local/checks/cancel", {
                "session": r["remote"], "ago": max(0.0, time.time() - r["at"]), "turn": turn}, timeout=10)
            # One that names no `waits` stopped the checks and knows nothing of timers and the rest.
            said.update(state="refused" if got.get("ok") is not True else "confirmed" if "waits" in got else "older",
                        error="", checks=got.get("checks") or [], waits=got.get("waits") or [])
        except node_client.NodeError as e:
            older = (e.status == 404 and "no such node" not in str(e)) or (e.status == 403 and "doesn't include that" in str(e))     # node_peer.allowed
            said.update(state="older" if older else "refused" if 400 <= (e.status or 0) < 500 else "unreachable",
                        error=str(e)[:200])
        said["next"] = time.time() + (ASK_MAX_S if said["state"] in ("older", "refused")
                                      else min(ASK_MAX_S, ASK_S * 2 ** min(r["tries"] // 4, 5)))
    with _lock:
        now = _d["far"].get(key)
        if not now or now["at"] != r["at"]:
            return                              # cancelled again meanwhile: that one asks for itself
        moved = said.get("state", now["state"]) != now["state"]
        now.update(said)
        _save()
    if moved:
        butler.cancel_answered(r["session"])


def far(sid: "str | None") -> list:
    """What the machines a cancelled chat ran on answered: [{node, state, error, at, checks, waits}]. state:
    asking | confirmed | unreachable | refused | older. Only confirmed means nothing there can wake it."""
    with _lock:
        _load()
        return [{k: r.get(k) for k in ("node", "state", "error", "at", "checks", "waits")}
                for r in _d["far"].values() if r["session"] == sid]


def asked(sid: str, wait: float = 3.0) -> list:
    """far(), once every machine answered or `wait` seconds went by. For a caller that reports it."""
    end = time.time() + wait
    while (got := far(sid)) and any(r["state"] == "asking" for r in got) and time.time() < end:
        time.sleep(0.05)
    return got


_COUNT = r"\d+ (?:passed|failed|skipped)"
_PASSED = re.compile(rf"⧖ Your checks finished\. `[^\n]+`: (?:{_COUNT}(?:, {_COUNT})*|exit code -?\d+)\."
                     r"(?: All \d+ failures were already known, none are new\.)?\nFull output: [^\n]*checks-last\.log")


def stops(sid: str, node: str, prompt: str, sent_by: "str | None") -> bool:
    """A turn `node` started in a chat cancelled here, and it never confirmed: does a verdict, or another wake,
    of the cancelled attempt run it? False once anyone else started a turn there: a later attempt's verdicts are
    its own. An older Mystical names nobody for a verdict: then only a whole report of a passing check, with not
    a word more, is one. Any other unnamed turn may be yours and runs; the board says that machine may wake it."""
    with _lock:
        _load()
        r = dict(_d["far"].get(f"{sid}:{node}") or {})
    if not r or r["state"] == "confirmed":
        return False
    from bridge import wakes

    def wake(by, text) -> bool:
        if not by or by.startswith("node:"):        # node_run._their_turn's word for no name
            return bool(_PASSED.fullmatch(str(text or "").strip()))
        return wakes.automatic(by, text)
    return wake(sent_by, prompt) and all(
        wake(t.get("sent_by"), t.get("prompt")) or wakes.woke(sid, t) for t in store.turns_of(sid) if t["started"] > r["at"])


def resume() -> None:
    """Boot: what was running died with the bridge. Say so, and send a verdict that never went out."""
    with _lock:
        _load()
        lost = [(c, r["command"], r["state"]) for c, r in _d["checks"].items() if r["state"] in OPEN]
        unsent = [c for c, r in _d["checks"].items() if r["state"] in OVER and not r.get("delivered") and not r.get("unheard")]
        owed = any(r["state"] != "confirmed" for r in _d["far"].values())
    if owed:
        threading.Thread(target=_round, daemon=True, name="checks-cancel").start()
    for cid in unsent:
        _deliver(cid)
    for cid, cmd, was in lost:
        when = f"while `{cmd}` ran" if was == "running" else f"before `{cmd}` could start"
        finish(cid, "lost", f"⧖ Your checks were cut off: Mystical restarted {when}, so there is no "
                            "verdict. It didn't pass or fail. Run it again if you still need the result.")


# ------- a chat that waits -------------------------------------------------------------------

def add(s: dict, a: dict) -> str:
    """wait_for kind=checks: the chat's own word that only these checks are left."""
    then = " ".join(str(a.get("then") or "").split())[:500]
    ids = a.get("checks")
    ids = [ids] if isinstance(ids, str) else ids
    if not then:
        return "Say what you'll do when they finish: `then` is required."
    if not isinstance(ids, list) or not ids or not all(isinstance(i, str) for i in ids):
        return "checks must be the ids run_checks gave you, like [\"chk-1a2b3c4d\"]."
    with _lock:
        _load()
        ids = list(dict.fromkeys(ids))
        known = {i: _d["checks"].get(i) for i in ids}
        bad = [i for i, r in known.items() if not r or r["session"] != s["id"]]
        if bad:
            return f"No check of this chat has the id {', '.join(bad)}. Use the ids run_checks gave you here."
        if lost := [i for i in ids if known[i].get("unheard")]:
            return (f"Not waiting. The result of {', '.join(lost)} wasn't passed on to you: {known[lost[0]]['unheard']} "
                    "Run it again if you need the result.")
        left = [i for i in ids if known[i]["state"] in OPEN]
        over = [f"{i} {known[i]['state']}" for i in ids if i not in left]
        if any(known[i]["state"] in ("failed", "lost") for i in ids) or not left:
            return f"Not waiting: {', '.join(over)}. The result is in this chat, or on its way. Carry on with it."
        _d["waits"][s["id"]] = {"ids": left, "then": then, "since": time.time()}
        _save()
    return (f"Waiting for {', '.join(left)}." + (f" Already over: {', '.join(over)}." if over else "")
            + " End your turn now with one line. The result starts your next turn. "
              "If the user sends a prompt first, the wait ends.")


def pending(sid: "str | None") -> "dict | None":
    """What this chat waits for: {checks: [{id, command, since}], then, since}, or None."""
    if not sid:
        return None
    with _lock:
        _load()
        return _view(sid)


def _view(sid: str) -> "dict | None":
    w = _d["waits"].get(sid)
    if not w:
        return None
    return {"kind": "checks", "then": w["then"], "since": w["since"],
            "checks": [{"id": i, "command": _d["checks"][i]["command"], "since": _d["checks"][i]["started"],
                        **({"held_up": h} if (h := _d["checks"][i].get("held_up")) else {})}
                       for i in w["ids"] if i in _d["checks"]]}


def label(w: "dict | None") -> str:
    """What a waiting chat reads, from its _view: checks that run, or ones that can't start yet."""
    why = {c.get("held_up") for c in (w or {}).get("checks") or [{}]}
    return LABEL if None in why else "Waiting for its Butler's machine" if "unreachable" in why else \
        "Waiting for room to run its checks" if "room" in why else "Waiting for a test slot"


def active() -> dict:
    with _lock:
        _load()
        return {sid: _view(sid) for sid in _d["waits"]}


def drop(sid: "str | None") -> bool:
    """The wait ends; its checks run on. True when there was one."""
    with _lock:
        _load()
        if not sid or _d["waits"].pop(sid, None) is None:
            return False
        _save()
        return True


def hold(sid: str) -> None:
    with _lock:
        _load()
        if sid not in _d["held"]:
            _d["held"][sid] = time.time()
            _save()


def held(sid: "str | None") -> bool:
    with _lock:
        _load()
        return bool(sid) and sid in _d["held"]


def told(sid: "str | None") -> None:
    with _lock:
        _load()
        if sid and _d["held"].pop(sid, None) is not None:
            _save()
