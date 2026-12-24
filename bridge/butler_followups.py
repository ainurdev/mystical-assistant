"""What is still owed on a Butler's board: who owes it, what waiting costs, what changed since.

A task can be finished while you still owe a decision or a test, and only a Retro said so. This is
a view over records that already exist, not another list a model fills in:

  commitment, deferred   your own words, kept by butler_remember (butler_memory)
  promise                an agent's own words, kept by butler_checkpoint (butler_notes)
  retro                  an item you set aside in a Retro
  handoff                an agent's passage that leaves you a step, recorded by butler_checkpoint
  saved                  an update or a pinned message you made a follow-up of

Nothing else becomes one. A completion, a recommendation, a pin or an unread report owes nothing, so
none is turned into an obligation, and no model reads the transcript to find more. A live question or
permission card stays on its task: it is never copied here.

Shared identity is explicit. Two asks are one follow-up when they are one chain of `replaces`, the same
carried Retro item, the same quote of the same message, or were joined by id (`follow_up`). Titles that
look alike are never merged: a wrong merge would close work nobody did.

Your words count here exactly when recall counts them (butler_memory.ledger): a check report an older board
took for yours neither owes nor settles anything, and what it had replaced is back. A report you save
yourself is yours to follow up, whoever wrote it.

State is the last thing said, by when it was said: a ledger entry, or what you pressed here. A message
nobody timed settles what it names and nothing else: it can't be shown to be later than another source
or your press. Reading a message or acknowledging it changes nothing. A resolved one opens again by itself only when a later message asks
for it again, and then says so. butler_followup_log keeps every result, so reopening loses none.

Nothing here starts a task, answers a card, tells an agent or notifies anyone. The quotes come from the
Butler's chats, so a paired device reads them only if it may read that chat (dashboard/server.py).
"""
import json
import math
import time
import uuid
from contextlib import closing

from bridge import butler, butler_journal, butler_updates, store, team
from bridge.butler import Refused

OWNER_OPEN = ("commitment", "deferred")
RESOLVED_PAGE = 20
MAX_DEFER_S = 366 * 86400
CHANGED_TASKS = 6       # tasks looked up per follow-up; its asks still list every one
COUNT_CAP = 100
_PASSAGE = "('text','result','report','figure','data','design','diff','steer','question')"


def _words(value, limit) -> str:
    return team.redact(" ".join(str(value or "").split()))[0][:limit]


# ------- putting the records together ------------------------------------------------------

def _retro(c, bid):
    """Each Retro item you once set aside, as (root, its copies oldest first). Its copy in a later
    Retro names the first one (`root`); the card of a live job has its own place."""
    groups = {}
    for r in c.execute("SELECT i.id,i.title,i.why,i.kind,i.ref,i.embed,i.state,i.later_until,i.updated,i.picks,i.presets,"
                       "i.reply,i.decision,i.none,r.state AS retro_state,r.created FROM retro_items i "
                       "JOIN retros r ON r.id=i.retro WHERE r.butler=? AND i.kind NOT IN ('permission','ack') "
                       "ORDER BY r.seq,i.ord", (bid,)):
        d = dict(r, ref=json.loads(r["ref"] or "{}"))
        if d["ref"].get("request_id"):
            continue
        groups.setdefault(d["ref"].get("root") or d["id"], []).append(d)
    for root, rows in groups.items():
        # A copy carried before roots existed names no successor: its follow-up is that successor's.
        if rows[-1]["state"] != "carried" and (rows[-1]["state"] == "later" or rows[-1]["ref"].get("root")):
            yield root, rows


def items(c, bid) -> list:
    """Every follow-up with its state. No journal is read here: a board poll calls it (summary)."""
    from bridge import butler_memory, retro
    own = {r["id"]: dict(r) for r in c.execute("SELECT * FROM butler_followups WHERE butler=?", (bid,))}
    out, alias, closers = {}, {}, []
    joined = {}
    links = c.execute("SELECT * FROM butler_followup_sources WHERE butler=? ORDER BY at,id", (bid,)).fetchall()
    for s in links:
        if s["record"]:
            joined[s["record"]] = s["followup"]

    def item(fid, **kw):
        return out.setdefault(fid, dict({"id": fid, "record": fid, "asks": [], "said": [], "why": "", "in_retro": False}, **kw))

    for fid, o in own.items():
        if o["kind"]:
            item(fid, kind=o["kind"], owes=o["owes"], title=o["title"], task=o["task"])
            out[fid]["said"].append((o["created"], "open", None, None, ""))
    for root, rows in _retro(c, bid):
        fid, last = "retro:" + root, rows[-1]
        it = item(fid, kind="retro", owes="you", title=last["title"], task=last["ref"].get("task"), why=last["why"] or "")
        it["record"] = "retro:" + last["id"]
        first = rows[0]
        embed = json.loads(first["embed"] or "null") or {}
        turn = embed.get("turn") or first["ref"].get("turn")
        it["asks"].append({"source": turn, "quote": embed.get("md") or first["title"], "task": it["task"],
                           "at": first["created"], "by": "retro"})
        for r in rows:
            alias["retro:" + r["id"]] = fid
        live = last["retro_state"] in retro.OPEN_STATES
        it["in_retro"] = live
        if last["state"] == "later":
            try:
                until = float(last["later_until"])
            except (TypeError, ValueError):
                until = None        # "at the next retro": you put it off, and it is still yours
            it["said"].append((last["updated"], "later" if until else "open", until, None, ""))
        elif last["state"] in ("answered", "done") and last["retro_state"] == "submitted":
            words = "Done" if last["state"] == "done" else last["decision"] or retro._answer_of(  # noqa: SLF001
                dict(last, picks=json.loads(last["picks"] or "[]"), presets=json.loads(last["presets"] or "[]")))
            it["said"].append((last["updated"], "resolved", None, words, "you"))
        else:
            it["said"].append((last["updated"], "open", None, None, ""))

    words = list(reversed(butler_memory.ledger(c, bid)))
    dropped = {r["id"]: r["replaces_id"] for r in c.execute("SELECT id,replaces_id FROM butler_memory WHERE butler=?", (bid,))}
    for r in words:
        dropped.pop(r["id"], None)
    notes = [dict(r) for r in c.execute("SELECT * FROM butler_notes WHERE butler=? ORDER BY at", (bid,))]
    for rows, open_kinds, who in ((words, OWNER_OPEN, "you"), (notes, ("promise",), "agent")):
        rows = {r["id"]: r for r in rows}
        replaced = {r["replaces_id"] for r in rows.values() if r["replaces_id"]}
        for head in rows.values():
            if head["id"] in replaced:
                continue
            path, seen = [head], {head["id"]}
            while path[-1]["replaces_id"] in rows and path[-1]["replaces_id"] not in seen:
                path.append(rows[path[-1]["replaces_id"]])
                seen.add(path[-1]["id"])
            asks = [r for r in reversed(path) if r["kind"] in open_kinds]
            above, ghosts = path[-1]["replaces_id"], []
            # A dropped fact retires nothing, but words that restate it are still the same follow-up:
            # what you pressed on it is kept under the id it had.
            while asks and above in dropped and above not in ghosts:
                ghosts.append(above)
                above = dropped[above]
            if above and (above in alias or above in out):
                fid = alias.get(above, above)
            elif asks:
                fid = next((g for g in reversed(ghosts) if g in own), asks[0]["id"])
            else:
                continue            # a plain decision or finding owes nothing
            into = joined.get(asks[0]["id"]) if asks else None
            closers.append((into or fid, head, asks, who, open_kinds, bool(into)))
            for r in path:
                alias[r["id"]] = into or fid
    # Joined records go last, so the follow-up they join is there whatever the order of the tables.
    for fid, head, asks, who, open_kinds, repeat in sorted(closers, key=lambda x: x[5]):
        if fid not in out:
            if not asks:
                continue
            newest = asks[-1]
            item(fid, kind=newest["kind"], owes=who, title=newest.get("topic") or newest["quote"], task=newest["task"])
        it = out[fid]
        it["asks"] += [{"source": r["source"], "quote": r["quote"], "task": r["task"], "at": r["at"], "by": who,
                        "untimed": r.get("order_unknown", False)} for r in asks]
        # An acknowledgement leaves it open, however an older board recorded it, and asks for nothing new.
        still = head["kind"] in open_kinds or head["kind"] == "acknowledged"
        if still and not repeat:
            it["record"] = head["id"]
        told = asks[-1] if still and asks else head
        if told.get("order_unknown"):
            # Not later than anything but what it replaces.
            at = asks[-1]["at"] if asks and not still and not asks[-1].get("order_unknown") else (
                it["said"][0][0] if not asks and it["said"] else 0)
        else:
            at = told["at"]
        if asks or not still:
            it["said"].append((at, "open" if still else "resolved", None, None if still else head["quote"],
                               "" if still else who, told["at"]))
    for s in links:
        if not s["record"] and s["followup"] in out:
            out[s["followup"]]["asks"].append({k: s[k] for k in ("source", "quote", "task", "at", "by")})

    now = time.time()
    for fid, it in out.items():
        o = own.get(fid) or {}
        it["why"] = o.get("why") or it["why"]
        if o.get("acted"):
            it["said"].append((o["acted"], o["state"], o["until"], o["result"], "you"))
        it["asks"].sort(key=lambda a: a["at"])
        said = it.pop("said")
        at, state, until, result, by, *shown = max(reversed(said), key=lambda s: s[0])     # of two at once, the last added
        timed = [a["at"] for a in it["asks"] if not a.pop("untimed", False)]
        pressed = bool(o.get("acted")) and at == o["acted"]
        it.update(state=state, until=until, at=at, result=result if state == "resolved" else None, by=by,
                  acted=pressed, again=False, back=False,
                  raised=it["asks"][0]["at"] if it["asks"] else at)
        if state == "resolved" and timed and timed[-1] > at:
            it.update(state="open", again=True, result=None)
        elif state == "open" and not pressed and any(s[1] == "resolved" for s in said):
            it["again"] = True
        elif state == "later" and until and until <= now:
            it.update(state="open", back=True)
        if shown:
            it["at"] = shown[0]         # as good a date as there is; the order above didn't rest on it
    for it in out.values():
        it["members"] = sorted({k for k, v in alias.items() if v == it["id"]} | {it["id"]})
    return sorted(out.values(), key=lambda i: i["asks"][-1]["at"] if i["asks"] else i["at"], reverse=True)


def pick(rows, fid) -> dict:
    """One follow-up, by its own id or the id of any record in it."""
    hit = next((i for i in rows if fid and fid in i["members"]), None)
    if not hit:
        raise Refused("No such follow-up on this board.")
    return hit


def summary(bid) -> dict:
    """The board's counts. Titles are the owner's words: the server drops this for a device that may
    not read the chat."""
    with closing(store._connect()) as c:
        rows = items(c, bid)
    yours = [i for i in rows if i["state"] == "open" and i["owes"] == "you"]
    out = {"yours": len(yours), "agents": sum(i["state"] == "open" and i["owes"] == "agent" for i in rows),
           "later": sum(i["state"] == "later" for i in rows)}
    if yours:
        out["first"] = yours[0]["title"][:160]
    return out


# ------- the view ----------------------------------------------------------------------------

def _changed(c, tasks, asks) -> list:
    """Per task: how it stands now and what it said after its last ask. Facts only, no reading of them."""
    since = {}
    for a in asks:
        if a["task"] in tasks:
            since[a["task"]] = max(a["at"], since.get(a["task"], 0))
    out = []
    for tid, at in sorted(since.items(), key=lambda x: -x[1])[:CHANGED_TASKS]:
        t = tasks[tid]
        sql = (f"FROM events e WHERE e.session_id IN (SELECT ? UNION SELECT session FROM butler_attempts WHERE task=?) "
               f"AND e.type IN {butler_journal._PUBLIC} AND e.ts>?" + butler_updates._VISIBLE)  # noqa: SLF001
        args = (t["session"], tid, at)
        n = c.execute(f"SELECT count(*) FROM (SELECT 1 {sql} LIMIT {COUNT_CAP})", args).fetchone()[0]
        moved = t["updated"] > at and t["state"] in ("done", "failed", "cancelled")
        if not n and not moved:
            continue
        row = {"task": t["seq"], "state": t["state"], "moved": moved, "updates": n, "last": None}
        if n:
            e = c.execute(f"SELECT e.* {sql} ORDER BY e.rowid DESC LIMIT 1", args).fetchone()
            said = butler_journal._event(e, 4000)  # noqa: SLF001
            row["last"] = {"quote": butler_journal.short(said.get("title") or said["body"], 180) or e["type"],
                           "session": e["session_id"], "turn": e["turn_id"], "seq": e["seq"], "at": e["ts"]}
        out.append(row)
    return out


def _where(c, source, mine) -> dict:
    """The passage a source names, while it is there and on this board. A deleted chat leaves its quote."""
    key = str(source or "")
    turn, _, seq = (key[7:], "", "") if key.startswith("prompt:") else key.partition(":")
    r = c.execute("SELECT session_id FROM turns WHERE id=?", (turn,)).fetchone() if turn else None
    if not r or r[0] not in mine:
        return {"session": None, "turn": None, "seq": None}
    return {"session": r[0], "turn": turn, "seq": int(seq) if seq.isdigit() else None}


def view(b, skip=0) -> dict:
    bid = b["id"]
    with closing(store._connect()) as c:
        c.execute("BEGIN")          # one moment of the board, whatever its agents write meanwhile
        rows = items(c, bid)
        tasks = {t["id"]: dict(t) for t in c.execute("SELECT id,seq,title,state,session,updated,cleared FROM butler_tasks "
                                                     "WHERE butler=?", (bid,))}
        mine = {bid} | {t["session"] for t in tasks.values()} | {r[0] for r in c.execute(
            "SELECT a.session FROM butler_attempts a JOIN butler_tasks t ON t.id=a.task WHERE t.butler=?", (bid,))}
        done = sorted((i for i in rows if i["state"] == "resolved"), key=lambda i: i["at"], reverse=True)
        shown = [i for i in rows if i["state"] != "resolved"] + done[skip:skip + RESOLVED_PAGE]
        log = {}
        for r in c.execute("SELECT followup,at,act,text,until FROM butler_followup_log WHERE butler=? ORDER BY at", (bid,)):
            log.setdefault(r["followup"], []).append({k: r[k] for k in ("at", "act", "text", "until")})
        out = []
        for i in shown:
            t = tasks.get(i["task"])
            asks = [{"task": (tasks.get(a["task"]) or {}).get("seq"), "quote": butler_journal.short(a["quote"], 400),
                     "at": a["at"], "by": a["by"], **_where(c, a["source"], mine)} for a in i["asks"]]
            out.append({**{k: i[k] for k in ("id", "kind", "owes", "state", "until", "at", "result", "by", "again", "back",
                                             "raised", "in_retro")},
                        "title": butler_journal.short(i["title"], 300), "why": butler_journal.short(i["why"], 500),
                        "task": {"seq": t["seq"], "title": t["title"], "session": t["session"],
                                 "archived": bool(t["cleared"])} if t else None,
                        "asks": asks, "changed": _changed(c, tasks, i["asks"]), "log": log.get(i["id"], [])})
    return {"items": out, "resolved": len(done), "skip": skip,
            **({"more": skip + RESOLVED_PAGE} if len(done) > skip + RESOLVED_PAGE else {})}


# ------- what you do with one --------------------------------------------------------------------

def _log(c, bid, fid, act, text=None, until=None):
    c.execute("INSERT INTO butler_followup_log(butler,followup,at,act,text,until) VALUES(?,?,?,?,?,?)",
              (bid, fid, time.time(), act, text, until))


def _own(c, bid, fid):
    """The row that holds what was pressed on, or said about, a record kept elsewhere."""
    c.execute("INSERT OR IGNORE INTO butler_followups(butler,id,created) VALUES(?,?,?)", (bid, fid, time.time()))


def _act(c, bid, fid, state, act, until=None, result=None):
    _own(c, bid, fid)
    c.execute("UPDATE butler_followups SET state=?,until=?,result=?,acted=? WHERE butler=? AND id=?",
              (state, until, result, time.time(), bid, fid))
    _log(c, bid, fid, act, result, until)


def _passage(c, bid, key):
    """A message of this board you can save: public output, a question, or words sent to one of its chats.
    Never a tool's input, a thought or a permission's payload."""
    from bridge import butler_memory, butler_quiet, message_pins
    key = str(key or "")
    chats = butler_memory.LINKS + ", chats AS (SELECT id,session FROM links UNION ALL SELECT NULL,?) "
    if key.startswith("prompt:"):
        r = c.execute(chats + "SELECT t.prompt,COALESCE(t.said_at,t.started) at,x.id task FROM chats x JOIN turns t ON t.session_id=x.session "
                      "WHERE t.id=?", (bid, bid, bid, key[7:])).fetchone()
        if r:
            return {"at": r["at"], "task": r["task"], "text": r["prompt"]}
    turn, _, seq = key.rpartition(":")
    if turn and seq.isascii() and seq.isdigit() and int(seq) < 2**63:
        r = c.execute(chats + "SELECT e.*,x.id task FROM chats x JOIN events e ON e.session_id=x.session "
                      f"WHERE e.turn_id=? AND e.seq=? AND e.type IN {_PASSAGE}", (bid, bid, bid, turn, int(seq))).fetchone()
        if r:
            ev = json.loads(r["payload"])
            said = message_pins._question(ev, {}) if r["type"] == "question" else (  # noqa: SLF001
                butler_journal._event(r, len(r["payload"])))  # noqa: SLF001
            if isinstance(said, dict):
                said = said["body"] or said.get("title") or ""
            return {"at": ev.get("said_at") or r["ts"], "task": r["task"], "text": butler_quiet.strip(said)}
    raise Refused("That message isn't on this Butler's board.")


def _add_source(c, bid, fid, source, task, quote, at, by, record=None):
    return c.execute("INSERT OR IGNORE INTO butler_followup_sources(butler,followup,source,task,quote,at,by,record) "
                     "VALUES(?,?,?,?,?,?,?,?)", (bid, fid, source, task, quote, at, by, record)).rowcount


def save(b, body) -> dict:
    """A follow-up from an update or a pinned message, or one more source for one you have."""
    bid, key = b["id"], str(body.get("source") or "")
    title, why = _words(body.get("title"), 160), _words(body.get("why"), 300)
    owes = body.get("owes") or "you"
    if owes not in ("you", "agent"):
        raise Refused("owes: you or agent.")
    with closing(store._connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        src = _passage(c, bid, key)
        quote = _words(src["text"], 400) or "Attachment"
        rows = items(c, bid)
        if body.get("follow_up"):
            hit = pick(rows, body["follow_up"])
            _own(c, bid, hit["id"])
            new = _add_source(c, bid, hit["id"], key, src["task"], quote, src["at"], "you")
            if why and not hit["why"]:
                c.execute("UPDATE butler_followups SET why=? WHERE butler=? AND id=?", (why, bid, hit["id"]))
            if hit["state"] == "resolved" and new:
                _act(c, bid, hit["id"], "open", "reopened")
            c.commit()
            return {"id": hit["id"], "added": bool(new)}
        if not title:
            raise Refused("Say what is owed.")
        # A second tap, or the phone after the desk: the same message under the same name is one.
        for i in rows:
            if (i["kind"] == "saved" and i["title"].casefold() == title.casefold()
                    and any(a["source"] == key for a in i["asks"])):
                c.rollback()
                return {"id": i["id"], "added": False}
        fid = "f" + uuid.uuid4().hex[:15]
        c.execute("INSERT INTO butler_followups(butler,id,kind,task,title,why,owes,created) VALUES(?,?,'saved',?,?,?,?,?)",
                  (bid, fid, src["task"], title, why, owes, time.time()))
        _add_source(c, bid, fid, key, src["task"], quote, src["at"], "you")
        _log(c, bid, fid, "saved")
        c.commit()
    return {"id": fid, "added": True}


def act(b, what, body) -> dict:
    """defer, resolve or reopen. Each says so when the other surface got there first."""
    bid = b["id"]
    with closing(store._connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        i = pick(items(c, bid), str(body.get("id") or ""))
        if what == "reopen":
            if i["state"] == "open":
                raise Refused("It is open already.")
            _act(c, bid, i["id"], "open", "reopened")
        elif i["state"] == "resolved":
            raise Refused("It is resolved already. Reopen it first.")
        elif what == "resolve":
            result = _words(body.get("result"), 800)
            if not result:
                raise Refused("Say how it ended.")
            _act(c, bid, i["id"], "resolved", "resolved", result=result)
        elif what == "defer":
            until, now = body.get("until"), time.time()
            if until is not None and (type(until) not in (int, float) or not math.isfinite(until)
                                      or not now < until <= now + MAX_DEFER_S):
                raise Refused("until: a time within a year, or nothing for no date.")
            _act(c, bid, i["id"], "later", "deferred", until=until)
        else:
            raise Refused("defer, resolve or reopen.")
        c.commit()
    return {"id": i["id"]}


# ------- what the Butler records -------------------------------------------------------------------

def handoff(b, a) -> dict:
    """butler_checkpoint kind=handoff: an agent's passage that leaves the owner a step."""
    bid, quote = b["id"], " ".join(str(a.get("quote") or "").split())
    title, why = _words(a.get("topic"), 160), _words(a.get("consequence"), 300)
    if a.get("replaces"):
        raise Refused("Only the owner's own words close a handoff: butler_remember with replaces.")
    with closing(store._connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        r = butler_journal.source(c, bid, a.get("source"))
        body = " ".join(butler_journal._event(r, len(r["payload"]))["body"].split())  # noqa: SLF001
        if not quote or len(quote) > 500 or quote not in body:
            raise Refused("Quote up to 500 characters from this public agent message.")
        rows = items(c, bid)
        had = next((i for i in rows if any(x["source"] == a["source"] and x["quote"] == quote and x["by"] == "agent"
                                           for x in i["asks"])), None)
        if had:
            c.rollback()
            return {"follow_up": had["id"], "state": had["state"], "added": False}
        if a.get("follow_up"):
            fid = pick(rows, str(a["follow_up"]))["id"]
            _own(c, bid, fid)
            c.execute("UPDATE butler_followups SET why=? WHERE butler=? AND id=? AND why=''", (why, bid, fid))
        else:
            if not title or not why:
                raise Refused("A handoff needs a topic (the step the owner takes) and the consequence of waiting.")
            fid = "f" + uuid.uuid4().hex[:15]
            c.execute("INSERT INTO butler_followups(butler,id,kind,task,title,why,owes,created) VALUES(?,?,'handoff',?,?,?,'you',?)",
                      (bid, fid, r["task"], title, why, r["ts"]))
        _add_source(c, bid, fid, a["source"], r["task"], quote, r["ts"], "agent")
        c.commit()
        state = pick(items(c, bid), fid)["state"]
    butler._publish(bid)  # noqa: SLF001
    return {"follow_up": fid, "state": state, "added": True}


def annotate(c, bid, row, a) -> None:
    """The consequence of a record butler_remember or butler_checkpoint just kept, or the follow-up it
    repeats. In the caller's transaction."""
    why, into = _words(a.get("consequence"), 300), a.get("follow_up")
    if not why and not into:
        return
    rows = items(c, bid)
    mine = next((i for i in rows if row["id"] in i["members"]), None)
    if not mine:
        raise Refused("Only a commitment, a deferred choice or a promise has a consequence or a follow_up.")
    if into:
        target = pick(rows, str(into))
        if target["id"] != mine["id"]:
            if row["replaces_id"]:
                raise Refused("A record that replaces another stays with it: leave out follow_up.")
            if target["owes"] != mine["owes"]:
                raise Refused("The same step has the same owner: this one is owed by someone else.")
            _own(c, bid, target["id"])
            _add_source(c, bid, target["id"], row["source"], row["task"], row["quote"], row["at"], mine["owes"], row["id"])
            mine = target
    if why:
        _own(c, bid, mine["id"])
        c.execute("UPDATE butler_followups SET why=? WHERE butler=? AND id=? AND why=''", (why, bid, mine["id"]))


# ------- routes -------------------------------------------------------------------------------------

def get(b, skip=0) -> "tuple[dict, int]":
    if not b:
        return {"error": "No such chat."}, 404
    far = butler._remote(b)  # noqa: SLF001
    if far:
        got, code = butler._forward(b, "GET", f"butler/followups?session={b['id']}&skip={skip or 0}")  # noqa: SLF001
        if code == 200:
            for i in got.get("items") or []:
                # Its chat has another id there; its tasks' chats have the same one here.
                for p in [*i.get("asks", []), *filter(None, (x.get("last") for x in i.get("changed", [])))]:
                    if p.get("session") == far[1]:
                        p["session"] = b["id"]
        return got, code
    if not butler.is_butler(b):
        return {"error": "This chat isn't a Butler."}, 400
    try:
        skip = int(skip or 0)
        if not 0 <= skip < 2**31:
            raise ValueError
    except ValueError:
        return {"error": "Invalid page."}, 400
    return view(b, skip), 200


def post(what, body, b) -> "tuple[dict, int]":
    if not butler.is_butler(b):
        return {"error": "This chat isn't a Butler."}, 400
    out = save(b, body) if what == "save" else act(b, what, body)
    butler._publish(b["id"])  # noqa: SLF001
    return {"ok": True, **out}, 200
