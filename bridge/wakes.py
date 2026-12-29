"""What may still start a turn in a cancelled Butler task: nothing that was waiting before the cancel.

Why. A cancelled task's checks were silenced (check_waits.py), but a timer, a PR, a CI run, a port, another
session, a usage reset, a sign-in, a goal, a helper's report could each start it again hours later, and
the agent went on with work you had stopped (task #16's report, 2026-12-24).

The cancel is one record per chat, check_waits' `cuts`: when (`at`), up to when it reaches (`to`), the turns
it stopped, and what it took away (`waits`, the evidence). Each thing that wakes a chat asks here:

  born before the cut     cut_since(sid, born): a wait, a park or a report from before it is the cancelled
                          attempt's. One from after it belongs to a later attempt and works as in any chat.
  by a cancelled turn     over(job): the turn the cancel stopped starts nothing on its way out.
  nobody came back since  still(sid): no turn but wakes ran after the cut. For news with no age of its own.

Races, without one big lock: the cancel writes its record first and then clears the lists (check_waits._sweep);
whoever wakes a chat takes its entry off its list, wakes, and then asks undo(). Whichever comes second
sees the other, so a wake is either never sent or taken back.

Only what the bridge sends by itself is taken back here. Your messages stay queued, and a turn you wrote into is
yours. The Butler's own queued messages to the task go too, by the task itself (butler._drop_words). What is waited on isn't touched: a CI run, another session, its other waiters.

Whose a message is comes from what was recorded when it was sent, never from how it starts: you may paste a
wake's own words and type under them, and the dashboard's prompts carry no sender. So:

  a sender's name    automatic(). Any but KINDS and the checks' own is a person's, or the Butler's.
  no name, queued    waiting(): the queue item's surface. Goals, councils and helpers queue on their own.
  no name, a turn    woke(): the queue item that started it, by the turn's id. No item left: it is yours.
  no name, a steer   yours (person()). Whatever the bridge steers in names itself.
  from before that   a steer event or a turn without a name counts as yours, also if it was a wake once: then
                     a cancel may leave one automatic turn running, and never removes a message of yours.

Stdlib only. Nothing here raises into a turn: a caller's own guard holds it.
"""

from bridge import sender, store

# Who sent a turn that started by itself.
KINDS = ("mystical:wait", "mystical:resume", "mystical:step", "mystical:mcp", "mystical:nudge", "mystical:goal",
         "mystical:council", sender.AGENT_BY, sender.CHECKS_BY, "mystical:spinoff-follow", "mystical:lock")
AUTO = "mystical:auto"      # another machine's word for "nobody typed it", from a Mystical that doesn't say who did
_SURFACES = ("goal", "council", "wait", "background")       # only the bridge queues here
_YOU = (*sender.PEOPLE, "browser")        # what you typed into a site's own window runs as yours too
CANCELLED = "This task was cancelled, so nothing will wake it. End your turn now."


def automatic(sent_by: "str | None", text: "str | None" = None) -> bool:
    """Is this sender the bridge itself, because something the chat waited for came? `text` is read only for
    AUTO: nobody typed that, so its words can tell a wake from the Butler's message."""
    from bridge import channel, check_waits, goals
    by = str(sent_by or "")
    if by == AUTO:
        text = str(text or "").lstrip()
        return text.startswith((*goals._BRIDGE_PROMPTS, channel.FRAME)) and not text.startswith(channel.FROM_USER)  # noqa: SLF001
    return by.startswith(check_waits.SENT_BY) or by in KINDS


def person(sent_by: "str | None") -> bool:
    """Did a person send this? No name is one: the dashboard's prompts have none."""
    return not sent_by or sent_by in _YOU


def waiting(it) -> bool:
    """Is this queue item a wake?"""
    from bridge import channel
    if it.sent_by:
        return automatic(it.sent_by, it.prompt)
    # channel._frame wrote the first words of everything on its surface, so there they do say who.
    return it.surface in _SURFACES or it.surface == "channel" and not it.prompt.startswith(channel.FROM_USER)


def woke(sid: str, turn: dict) -> bool:
    """Did a wake start this turn of the store?"""
    if turn.get("sent_by"):
        return automatic(turn["sent_by"], turn.get("prompt"))
    from bridge import queue_manager
    items = queue_manager.get().items_of(sid, turn["id"])
    return bool(items) and all(waiting(it) for it in items)


def cut_since(sid: "str | None", born: "float | None") -> bool:
    """Was this chat's task cancelled after `born`?"""
    from bridge import check_waits
    cut = check_waits.cut(sid)
    return bool(cut) and (born or 0) <= cut["to"]


def over(job) -> bool:
    """Is this turn one of a cancelled attempt? Not once you or the Butler wrote into it after that."""
    from bridge import check_waits
    cut = check_waits.cut(getattr(job, "store_session_id", None))
    if not cut or job.id in cut["kept"]:
        return False
    started = getattr(job, "started", None)
    return job.id in cut["turns"] or (started is not None and started <= cut["to"])


def stopping(sid: str) -> bool:
    """Is the turn that runs here now one a cancel is stopping? It registers no new wait."""
    from bridge import runner
    job = runner.live_job(sid)
    return job is not None and over(job)


def still(sid: "str | None") -> bool:
    """Cancelled, and nobody started a turn here since."""
    from bridge import check_waits
    cut = check_waits.cut(sid)
    return bool(cut) and not cut["kept"] and all(
        t["started"] <= cut["to"] or woke(sid, t) for t in store.turns_of(sid))


def deaf(sid: "str | None", born: "float | None") -> bool:
    """Does a report from `born` reach nobody here any more?"""
    return cut_since(sid, born) or still(sid)


def drop_waits(sid: str, before: "float | None" = None) -> list:
    """Take this chat off every waiting list, for what was there up to `before` (None: all). What it took, as
    evidence: [{kind, what, then, since}]."""
    from bridge import limits, timed_waits, waits
    took = []
    if w := timed_waits.drop(sid, before):
        on = next((f"{k} {w[k]}" for k in ("pr", "run", "port") if w.get(k)), "a timer")
        took.append({"kind": w["kind"], "what": on, "then": w.get("then"), "since": w["since"]})
    w = waits.get(sid)
    if waits.drop(sid, before) and w:
        took.append({"kind": "session", "what": w["title"], "then": w.get("then"), "since": w["since"]})
    p = limits.parked_entry(sid)
    if limits.cancel(sid, before) and p:
        took.append({"kind": "limit" if p.get("kind") != "server" else "retry", "what": "a usage reset" if p.get("kind") != "server"
                     else "a retry after an API error", "then": None, "since": p.get("since")})
    return took


def undo(sid: str, born: "float | None", item: "str | None" = None, job=None) -> bool:
    """A wake for something from `born` just went out: as a queue item, or as a turn. Take it back if the task was
    cancelled meanwhile. True when it was."""
    if not cut_since(sid, born):
        return False
    from bridge import queue_manager, runner
    jobs = [job] if job is not None else []
    if item:
        jobs += [runner.get_job(j) for j in queue_manager.get().withdraw(sid, lambda it, _turn: it.id == item)]
    _stop(jobs)
    return True


def clear(sid: str) -> None:
    """Take back whatever a cancelled turn's end, or a report, set going here while the cancel came in."""
    from bridge import check_waits, queue_manager, runner
    check_waits.keep(sid, drop_waits(sid))
    jobs = [runner.get_job(j) for j in queue_manager.get().withdraw(sid, lambda it, _turn: waiting(it))]
    live, last = runner.live_job(sid), store.last_turn(sid)
    if live is not None and last and last["id"] == live.id and woke(sid, last):
        jobs.append(live)
    _stop(jobs)


def _stop(jobs: list) -> None:
    from bridge import check_waits
    for job in {id(j): j for j in jobs if j is not None}.values():
        if not check_waits._person_in(getattr(job, "events", None)):     # noqa: SLF001
            check_waits.stop(job)
