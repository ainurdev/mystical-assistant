"""What a Butler did to an agent, as cards in the Butler's own chat: it started one, sent one
back to work, told it something, answered its question.

Why it is an event of its own. The tool row said "butler_tell" and nothing about what was said,
and half of these don't happen in a tool call at all: a task that waited starts when another
one's turn ends, a queued message goes out minutes later. So the code that does the thing
records it, after it is done, with the words as they were sent. A card is never read off a
tool's name or its result text.

One `butler_activity` event per thing done, and it says only what is known at that moment:
  started    a task's first turn began. `retry`: it had an agent before; `after`: the task it waited for
  queued     a task was filed and can't start yet: it waits for `after`, or for a free place
  added      words for a task that hasn't started: they are in its brief now
  sent       words that went into the agent's running turn
  resumed    words that woke an agent whose turn was over. `was`: done, failed or stopped
  held       words that wait for the agent's turn to end. Not delivered yet
  delivered  those words, once they went out
  answered   a question card of the agent's took the answer. `by`: butler, or you in the Butler's chat
  reopened   an archived task is on the board again; nothing was sent and nothing runs
  unsure     words sent to an agent on another machine, which didn't answer: it may have them (`error` says so)
  failed     a start or a message (`what`) that was refused, and why
A queued task that starts later has two cards, because two things happened, at two times.

`said` is the brief or message without what the bridge adds around it (the child's standing note,
the branch line, the "[from the Butler]" lead), with secrets cut (team.redact). No `said`, nothing
to open. Between turns the card joins the Butler's last turn, through the journal's own queue,
so it can't overtake an event written before it.

Chats from before this get theirs from the record that was kept anyway: a task's row and its
session's turns, which carry who sent them (past()). They are made on each read and never
stored. Answers and queueing left no such record, so those have no card there. What is found is
kept (_found): it lies before the first recorded card, so it can't change, and looking again
through hundreds of agents on every open of a long Butler took over a second.

A Butler made here whose turns run on another machine: its cards inside a turn come with that
turn (node_run), and nothing here heard of the ones between turns. So reading its chat asks that
machine for them (pull), over the board's own route: the answer is that chat's cards and nothing
else (kept), to a device that may read the chat (dashboard/server.py). Asked for only while
somebody reads the chat; a machine that is off, or older than this, leaves the chat as it was.
Cards from before that machine recorded any aren't made up here. A mirrored chat gets its cards
with its own sync (node_mirror)."""
import re
import sys
import threading
import time
import uuid
from contextlib import closing

from bridge import store

TYPE = "butler_activity"
LEAD = re.compile(r"\A\[from the Butler “.*?”\] ", re.S)
NEAR_S = 60         # older evidence this close to the first recorded card is that card's own
GAP_S = 5           # a turn that began this long after the last one ended woke an agent that had stopped

PULL_EVERY = 5.0    # a chat's other machine is asked at most this often
PULL_MAX = 200      # cards in one answer; the next read gets the rest
OLD_NODE_S = 600    # a machine whose Mystical has no cards to give is left alone this long
FIELDS = {"id": str, "action": str, "n": int, "title": str, "session": str, "project": str, "said": str,
          "qa": list, "after": int, "retry": bool, "was": str, "by": str, "what": str, "error": str}

_lock = threading.Lock()
_pulling: "set[str]" = set()
_pulled: "dict[str, float]" = {}     # chat -> when its other machine was last asked
_no_cards: "dict[str, float]" = {}   # machine -> when to ask it again
_found: "dict[str, tuple]" = {}      # Butler -> (what it was read from, _evidence's answer)
FOUND_KEEP = 32
_out: "dict[str, str]" = {}     # queue items that went out ("") or won't (why), so tell() doesn't call them waiting


def _clean(text) -> str:
    from bridge import team
    return team.redact(str(text or "").strip())[0]


def note(butler_id: str, action: str, t: dict, said: str = "", **more) -> None:
    """Put one card in the Butler's chat. Never raises: the thing it tells of is done already."""
    try:
        ev = {"type": TYPE, "id": "a" + uuid.uuid4().hex[:10], "action": action, "n": t.get("seq"),
              "title": _clean(t.get("title")), "session": t.get("session") or None,
              "project": t.get("project") or None, "said": _clean(said),
              **{k: v for k, v in more.items() if v}}
        from bridge import runner
        job = runner.live_job(butler_id)
        if job is not None and hasattr(job, "add"):
            job.add(ev)
            return
        turn = store.latest_turn_id(butler_id)
        if turn:
            runner._ensure_journal_thread()                      # noqa: SLF001
            runner._journal_q.put((butler_id, turn, ev))         # noqa: SLF001
    except Exception as e:  # noqa: BLE001
        print(f"[butler] activity {action}: {e!r}", file=sys.stderr)


def filed(butler_id: str, t: "dict | None", retry: bool = False) -> None:
    """A task that was filed and is still not running."""
    from bridge import butler
    if not t or t["state"] not in ("queued", "waiting"):
        return
    dep = butler.task(t.get("after")) if t["state"] == "waiting" else None
    note(butler_id, "queued", t, t.get("brief"), after=(dep or {}).get("seq"), retry=retry)


def started(butler_id: str, t: dict, sid: str) -> None:
    from bridge import butler
    dep = butler.task(t.get("after"))
    note(butler_id, "started", {**t, "session": sid}, t.get("brief"), retry=_tried(t["id"]), after=(dep or {}).get("seq"))


def _tried(tid: str) -> bool:
    with closing(store._connect()) as c:  # noqa: SLF001
        return c.execute("SELECT 1 FROM butler_attempts WHERE task=? LIMIT 1", (tid,)).fetchone() is not None


def answers(card: dict, given: list) -> list:
    """A question card and its answer as [{q, a}], in the card's order."""
    qs, out = card.get("questions") or [], []
    for i, a in enumerate(x for x in given if isinstance(x, dict)):
        head = a.get("header")
        q = next((q for q in qs if head and head in (q.get("header"), q.get("question"))),
                 qs[i] if i < len(qs) else {})
        words = "\n".join(x for x in (", ".join(map(str, a.get("labels") or [])), str(a.get("notes") or "").strip()) if x)
        if words:
            out.append({"q": _clean(q.get("question") or q.get("header") or head), "a": _clean(words)})
    return out


def held(butler_id: str, t: dict, qid: str, text: str) -> None:
    """After a queue took a message: a card saying it waits, unless it went out already."""
    with _lock:
        if qid not in _out:
            note(butler_id, "held", t, text)


def _left(qid: str, why: str) -> None:
    _out[qid] = why
    while len(_out) > 500:
        _out.pop(next(iter(_out)))


def not_sent(qid: str) -> str:
    """Why the queue didn't send this message after all, or ""."""
    with _lock:
        return _out.get(qid) or ""


def refused(item, why: str, action: str) -> None:
    """The prompt queue won't send `item`, a Butler's message to its task (queue_manager)."""
    try:
        from bridge import butler
        t = butler.task((item.task or {}).get("id") or "") or butler.task_of(item.session_id)
        with _lock:
            _left(item.id, why)
        if t:
            note(t["butler"], action, {**t, "session": item.session_id}, LEAD.sub("", item.text or ""), what="message", error=why)
    except Exception as e:  # noqa: BLE001 — never into the queue
        print(f"[butler] activity refused: {e!r}", file=sys.stderr)


def went(item, first: bool) -> None:
    """The prompt queue sent `item` (queue_manager calls this for a Butler's message only).
    `first`: at once, as it was queued: nothing was running, so this woke the agent."""
    try:
        from bridge import butler, runner
        t = butler.task_of(item.session_id)
        if not t:
            return
        said = LEAD.sub("", item.text or "")
        why = getattr(runner.get_job(item.job_id), "refusal", None) if item.job_id else None
        with _lock:
            _left(item.id, "")
            if why:
                note(t["butler"], "failed", t, said, what="message", error=_clean(why)[:300])
            elif first:
                note(t["butler"], "resumed", t, said, was=t["state"] if t["state"] in ("done", "failed") else "stopped")
            else:
                note(t["butler"], "delivered", t, said)
    except Exception as e:  # noqa: BLE001 — never into the queue
        print(f"[butler] activity went: {e!r}", file=sys.stderr)


def unreached(job, t: dict) -> None:
    """A turn for another machine that ended without that machine taking it: its card said it
    started or went out, so say that it didn't arrive."""
    from bridge import butler
    if (getattr(job, "sent_by", None) == butler.SENT_BY and getattr(job, "node", None)
            and getattr(job, "status", "") == "error" and not getattr(job, "remote_job", None)):
        note(t["butler"], "failed", t, what="reach", error=_clean(getattr(job, "error_msg", "") or "")[:300])


# ------- a Butler that runs on another machine -------------------------------------------

def kept(session: dict, cursor: int = 0) -> dict:
    """This chat's recorded cards from `cursor` on, for the machine it was made on. Not those of
    a turn running now: they go there with that turn."""
    from bridge import runner
    job = runner.live_job(session["id"])
    cards = store.activity(session["id"], cursor, PULL_MAX)
    if job is not None:
        cards = cards[:next((i for i, c in enumerate(cards) if c["turn"] == job.id), len(cards))]
    return {"cards": cards, "now": time.time()}


def pull(session: "dict | None", wait: float = 0) -> None:
    """Somebody reads this chat: get the cards its Butler's other machine kept between turns.
    On a thread, so a slow machine never holds the read; `wait`: give it this long to make it
    into this read. Nothing for a chat that isn't a Butler made here and run elsewhere."""
    from bridge import butler
    if not butler.is_butler(session) or butler._mirror(session):     # noqa: SLF001
        return
    node, rsid = butler._remote(session) or ("", "")                 # noqa: SLF001
    if not rsid:
        return
    sid, now = session["id"], time.time()
    with _lock:
        if sid in _pulling or now - _pulled.get(sid, 0) < PULL_EVERY or now < _no_cards.get(node, 0):
            return
        _pulling.add(sid)
        _pulled[sid] = now
    t = threading.Thread(target=_pull, args=(session, node, rsid), daemon=True, name="butler-cards")
    t.start()
    if wait:
        t.join(wait)


def _pull(session: dict, node: str, rsid: str) -> None:
    from bridge import butler, node_client, node_mirror, node_trust, runner
    sid = session["id"]
    try:
        if not node_client.online(node):
            return
        start = int((butler.meta(session).get("cards") or {}).get(rsid) or 0)
        got, code = butler._forward(session, "GET", f"butler?session={sid}&cards={start}")    # noqa: SLF001
        if code != 200:
            return
        if not isinstance(got.get("cards"), list):      # its board: a Mystical from before this
            _no_cards[node] = time.time() + OLD_NODE_S
            return
        # Its clock isn't this one's, and the turns here have this one's times.
        skew = time.time() - float(got.get("now") or time.time())
        following = getattr(runner.live_job(sid), "remote_job", None)
        cards, upto = [], start
        for c in got["cards"]:
            if following and c.get("turn") == following:
                break           # still arriving with that turn
            cards.append({"type": TYPE, "at": min(float(c["at"]) + skew, time.time()),
                          **{k: c[k] for k, kind in FIELDS.items() if isinstance(c.get(k), kind)}})
            upto = int(c["seq"]) + 1
        if not cards:
            return
        if ((node_trust.remote(node) or {}).get("level") == "admin"
                and any(c.get("session") and not store.get_session(c["session"]) for c in cards)):
            # An agent started since that machine's chats were last listed: list them, so the
            # card's title opens it.
            try:
                node_mirror.sync_list(session["chat_id"], node)
            except Exception as e:  # noqa: BLE001 — the next list brings it
                print(f"[butler] activity list: {e!r}", file=sys.stderr)
        # Behind the events already on their way to the store: a card among them isn't new.
        put = threading.Event()
        runner._ensure_journal_thread()                              # noqa: SLF001
        runner.journal_then(lambda: (_put(sid, rsid, cards, upto), put.set()))
        put.wait(5)
    except Exception as e:  # noqa: BLE001 — the chat reads on without them
        print(f"[butler] activity from {node[:8]}: {e!r}", file=sys.stderr)
    finally:
        with _lock:
            _pulling.discard(sid)


def _put(sid: str, rsid: str, cards: list, upto: int) -> None:
    from bridge import pubsub
    for c in cards:
        turn = store.place_activity(sid, c)
        if turn:
            ev = {k: v for k, v in c.items() if k != "at"}
            seq = store.append_event(sid, turn, ev, ts=c["at"])
            pubsub.publish(f"session:{sid}", {**ev, "seq": seq})

    def moved(m: dict) -> None:
        m["cards"] = {**(m.get("cards") or {}), rsid: upto}
    store.edit_butler(sid, moved)


def linked(session: "dict | None", data: dict) -> dict:
    """A card from another machine names the agent's chat and project as that machine does. Its
    chat has the same id where this one lists it (node_mirror), its project may not; where that
    machine doesn't let this one list its chats there is nothing to open, so no link."""
    if not (session or {}).get("node") or not any(e.get("type") == TYPE for e in data.get("events") or []):
        return data
    from bridge import butler, node_trust
    node = (butler._remote(session) or ("",))[0]                     # noqa: SLF001
    lists = (node_trust.remote(node) or {}).get("level") == "admin" if node else False
    rows: dict = {}

    def one(e: dict) -> dict:
        sid = e.get("session") if e.get("type") == TYPE else None
        if not sid:
            return e
        if sid not in rows:
            rows[sid] = store.get_session(sid)
        if rows[sid]:
            return {**e, "project": rows[sid].get("project")}
        return e if lists else {**e, "session": None}
    return {**data, "events": [one(e) for e in data["events"]]}


# ------- chats from before the cards ----------------------------------------------------

def _evidence(bid: str, until: float) -> list:
    """(when, card) for what the tasks' own sessions show the Butler sent them before `until`,
    oldest first."""
    from bridge import butler
    with closing(store._connect()) as c:  # noqa: SLF001
        tasks = [dict(r) for r in c.execute(
            "SELECT id,seq,title,project,session FROM butler_tasks WHERE butler=? ORDER BY seq", (bid,))]
        if not tasks:
            return []
        sids: dict = {t["id"]: [] for t in tasks}
        for r in c.execute("SELECT a.task,a.session FROM butler_attempts a JOIN butler_tasks t ON t.id=a.task "
                           "JOIN sessions s ON s.id=a.session WHERE t.butler=? UNION "
                           "SELECT t.id,t.session FROM butler_tasks t JOIN sessions s ON s.id=t.session WHERE t.butler=?",
                           (bid, bid)):
            if r[0] in sids:
                sids[r[0]].append(r[1])
        # What the answer is made of, but for the turns: those before `until` are over, and an
        # action since then has a card, which moves `until`.
        key = (until, tuple(tuple(t.values()) for t in tasks), tuple(map(tuple, sids.values())))
        with _lock:
            had = _found.get(bid)
        if had and had[0] == key:
            return had[1]
        out = []
        for t in tasks:
            firsts = []
            for sid in sids[t["id"]]:
                end = None
                for i, r in enumerate(c.execute(
                        "SELECT id,sent_by,started,elapsed,CASE WHEN sent_by=? THEN prompt END AS prompt "
                        "FROM turns WHERE session_id=? ORDER BY seq", (butler.SENT_BY, sid))):
                    said = r["prompt"] or ""
                    if r["sent_by"] == butler.SENT_BY and r["started"] and r["started"] < until:
                        if i == 0:
                            brief = c.execute("SELECT brief FROM butler_tasks WHERE id=?", (t["id"],)).fetchone()[0] or ""
                            firsts.append((r["started"], sid, brief if brief in said else ""))
                        elif LEAD.match(said):
                            woke = end is not None and r["started"] - end > GAP_S
                            out.append((r["started"], r["id"], "resumed" if woke else "delivered", t, sid, LEAD.sub("", said), {}))
                    end = r["started"] + (r["elapsed"] or 0) if r["started"] and r["elapsed"] is not None else None
                for r in c.execute("SELECT seq,payload,ts FROM events WHERE session_id=? AND type='steer' AND ts<? ORDER BY seq",
                                   (sid, until)):
                    said = str(store.parse_json(r["payload"]).get("text") or "")
                    if LEAD.match(said):
                        out.append((r["ts"], f"{sid}-{r['seq']}", "sent", t, sid, LEAD.sub("", said), {}))
            for k, (at, sid, brief) in enumerate(sorted(firsts, key=lambda f: f[0])):
                out.append((at, f"{sid}-0", "started", t, sid, brief, {"retry": True} if k else {}))
    found = [(at, {"type": TYPE, "id": f"p{key_}", "action": action, "n": t["seq"], "title": _clean(t["title"]),
                   "session": sid, "project": t.get("project") or None, "said": _clean(said), **more})
             for at, key_, action, t, sid, said, more in sorted(out, key=lambda x: x[0])]
    with _lock:
        _found.pop(bid, None)
        _found[bid] = (key, found)
        while len(_found) > FOUND_KEEP:
            _found.pop(next(iter(_found)))
    return found


def past(session: "dict | None", data: dict) -> dict:
    """A whole Butler transcript with the cards its history can prove, each in the turn that was
    the last to begin before it. A page's paging and its cursor count stored events, whose seq is a
    whole number: these sit between two of them, and never open a turn."""
    from bridge import butler
    events, turns = data.get("events") or [], data.get("turns") or []
    if not events or not butler.is_butler(session):
        return data
    try:
        known = [e["at"] for e in events if e.get("type") == TYPE and e.get("at")]
        until = min(known) - NEAR_S if known else float("inf")
        found = _evidence(session["id"], until)
        if not found:
            return data
        begun = {t["id"]: t.get("started") or 0 for t in turns}
        since = [max(begun.get(e["turn_id"], 0), e.get("at") or 0) for e in events]
        slots: dict = {}
        i = len(since) - 1
        for at, ev in reversed(found):      # newest first, so the place only moves back
            while i >= 0 and since[i] > at:
                i -= 1
            if i < 0:
                break
            slots.setdefault(i, []).insert(0, (at, ev))
        out = []
        for k, e in enumerate(events):
            out.append(e)
            for n, (at, ev) in enumerate(slots.get(k, ()), 1):
                out.append({**ev, "seq": e["seq"] + n / (len(slots[k]) + 1), "turn_id": e["turn_id"], "at": at})
        return {**data, "events": out}
    except Exception as e:  # noqa: BLE001 — history without its cards beats no history
        print(f"[butler] past activity: {e!r}", file=sys.stderr)
        return data
