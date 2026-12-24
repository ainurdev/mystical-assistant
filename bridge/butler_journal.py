"""Small, replayable reads of a Butler's journal.

A model reading a child's public report must never acknowledge it for its owner.
Two positions per attempt keep late events (even for an earlier turn) and new
instructions independent. Positions are a convenience, never evidence of delivery.
The journal remains authoritative, including cleared tasks and previous attempts.
"""
import heapq
import json
from contextlib import closing

from bridge import butler, butler_memory, butler_updates, sender, store, team

_PUBLIC = "('text','result','report','figure','data','design','diff')"
_CHANGES = "('text','result','report','figure','data','design','diff','steer','error')"
PAGE = 10


def number(value):
    if type(value) is not int or not 0 <= value < 2**63:
        raise butler.Refused("Use the number returned by the previous page.")
    return value


def short(value, limit=240):
    text = team.redact(butler_memory.clean(value))[0]
    return text if len(text) <= limit else text[:limit] + "…"


def _instruction(row, limit=600, offset=0):
    body = team.redact(row["prompt"])[0]
    item = {"kind": "instruction", "turn": row["id"], "source": "prompt:" + row["id"],
            "at": row["started"], "sender": row["sent_by"], "body": body[offset:offset + limit]}
    if len(body) > offset + limit:
        item["offset"] = offset + limit
    return item


def _event(row, limit=600, offset=0):
    ev = json.loads(row["payload"])
    title = ev.get("title") or ev.get("caption") or ""
    body = next((ev.get(k) for k in ("text", "result", "snapshot", "summary", "caption", "message")
                 if isinstance(ev.get(k), str) and ev[k]), "")
    body = team.redact(body)[0]
    item = {"source": f"{row['turn_id']}:{row['seq']}", "kind": row["type"], "at": row["ts"],
            "body": body[offset:offset + limit]}
    if row["type"] == "steer":
        by = ev.get("sent_by")
        item["sender"] = by or (None if sender.who(by, ev.get("text")) == sender.OWNER else "automatic or unverified")
    if ev.get("path") and row["type"] == "report":
        item["path"] = short(ev["path"])
    if title:
        item["title"] = short(title, 120)
    if len(body) > offset + limit:
        item["offset"] = offset + limit
    return item


def source(c, bid, key, *, public_only=True):
    """Only public prose/artifacts by this Butler or one of its own attempts."""
    types = _PUBLIC if public_only else _CHANGES
    tid, _, seq = str(key or "").rpartition(":")
    if tid and seq.isascii() and seq.isdigit() and len(seq) <= 19 and int(seq) < 2**63:
        row = c.execute(butler_memory.LINKS + f"""
            SELECT e.*,l.id task,l.seq number FROM turns t
            JOIN events e ON e.session_id=t.session_id AND e.turn_id=t.id
            LEFT JOIN links l ON l.session=e.session_id
            WHERE t.id=? AND e.seq=? AND (e.session_id=? OR l.id IS NOT NULL)
            AND e.type IN {types}""", (bid, bid, tid, int(seq), bid)).fetchone()
        if row:
            return row
    raise butler.Refused("Use a public source from butler_changes or butler_history on this board.")


def changes(b, a):
    """Advance the model's bookmark only through returned rows. Explicit replay never rewinds it."""
    bid = b["id"]
    t = butler.find(bid, a.get("task") or "", history=True)
    sid = t["session"]
    if not sid:
        raise butler.Refused("This task has no session yet.")
    with closing(store._connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        saved = c.execute("SELECT turn_seq,event_seq FROM butler_positions WHERE butler=? AND session=?",
                          (bid, sid)).fetchone()
        ts, es = saved or (-1, -1)
        bookmark = (ts, es)
        after = a.get("after")
        if after == "start":
            ts = es = -1
        elif after is not None:
            try:
                attempt, x, y = str(after).split("/")
                ts, es = int(x), int(y)
                if attempt != sid or min(ts, es) < -1 or max(ts, es) >= 2**63:
                    raise ValueError
            except ValueError:
                raise butler.Refused("Use this attempt's cursor, or start to replay it.") from None
        advance = bookmark == (ts, es)
        start = f"{sid}/{ts}/{es}"
        turns = c.execute("SELECT id,seq,started,prompt,sent_by FROM turns WHERE session_id=? AND seq>? "
                          "ORDER BY seq LIMIT ?", (sid, ts, PAGE + 1)).fetchall()
        events = c.execute(f"SELECT e.* FROM events e WHERE e.session_id=? AND e.seq>? "
                           f"AND e.type IN {_CHANGES}" + butler_updates._VISIBLE + " ORDER BY e.seq LIMIT ?",
                           (sid, es, PAGE + 1)).fetchall()
        rows = list(heapq.merge(turns, events, key=lambda r: r["ts"] if "ts" in r.keys() else r["started"]))
        items = []
        for r in rows[:PAGE]:
            if "ts" in r.keys():
                es = r["seq"]
                items.append(_event(r))
            else:
                ts = r["seq"]
                items.append(_instruction(r))
        # The result can repeat the last text verbatim. Keep a direct link
        # even when Updates suppresses that duplicate or it arrived late.
        last = c.execute("SELECT id,status,(SELECT seq FROM events e WHERE e.session_id=t.session_id "
                         "AND e.turn_id=t.id AND e.type='result' ORDER BY e.seq DESC LIMIT 1) result_seq "
                         "FROM turns t WHERE session_id=? ORDER BY seq DESC LIMIT 1", (sid,)).fetchone()
        if advance:
            c.execute("INSERT OR REPLACE INTO butler_positions VALUES(?,?,?,?)", (bid, sid, ts, es))
        c.commit()
    result = f"{last['id']}:{last['result_seq']}" if last and last["result_seq"] is not None else None
    return {"task": t["seq"], "session": sid, "state": t["state"], "turn": last["id"] if last else None,
            "status": last["status"] if last else None, "result_source": result,
            "items": items, "more": len(rows) > PAGE,
            "from": start, "next": f"{sid}/{ts}/{es}",
            "cards": [{k: p[k] for k in ("kind", "request_id") if k in p}
                      for p in butler._cards(t, butler._job_of(t))]}


def history(b, a):
    """Search public messages across attempts or retrieve one source in full, in chunks."""
    bid = b["id"]
    with closing(store._connect()) as c:
        if a.get("source"):
            offset = number(a.get("offset", 0))
            key = str(a["source"])
            if key.startswith("prompt:"):
                row = c.execute(butler_memory.LINKS + """
                    SELECT t.id,t.started,t.sent_by,t.prompt,l.seq number FROM links l
                    JOIN turns t ON t.session_id=l.session WHERE t.id=?""", (bid, bid, key[7:])).fetchone()
                if not row:
                    raise butler.Refused("No such task instruction on this board.")
                return dict(_instruction(row, 4000, offset), task=row["number"])
            r = source(c, bid, key, public_only=False)
            return dict(_event(r, 4000, offset), task=r["number"])
        task = butler.find(bid, a["task"], history=True)["id"] if a.get("task") else None
        sql = butler_memory.LINKS + f""", chats AS (
                 SELECT id,seq,session FROM links UNION ALL SELECT NULL,NULL,?
               ) SELECT e.rowid,e.*,l.seq number FROM chats l JOIN events e ON e.session_id=l.session
               WHERE e.type IN {_PUBLIC}"""
        args = [bid, bid, bid]
        if task:
            sql += " AND l.id=?"
            args.append(task)
        if "before" in a:
            sql += " AND e.rowid<?"
            args.append(number(a["before"]))
        q = butler_memory.clean(a.get("query")).casefold()
        items = []
        for r in c.execute(sql + butler_updates._VISIBLE + " ORDER BY e.rowid DESC", args):
            item = _event(r)
            if q:
                body = _event(r, len(r["payload"]))["body"]
                at = body.casefold().find(q)
                if at < 0 and q not in (item.get("title", "") + " " + item.get("path", "")).casefold():
                    continue
                if at >= 500:
                    item = _event(r, offset=at - 120)
                    item["start"] = at - 120
            if len(items) == PAGE:
                return {"items": items, "before": items[-1]["id"]}
            items.append(dict(item, id=r["rowid"], task=r["number"], session=r["session_id"]))
        return {"items": items}
