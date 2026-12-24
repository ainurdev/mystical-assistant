"""One searchable inbox over the existing public journal, including unfinished turns.

Reading reports should not depend on a model deciding to repeat them in a final
answer. A notice and an unread item are separate: only an explicit user gesture
marks an event read, on the machine owning the Butler. No copies of tool inputs,
thoughts, prompts, or permission payloads are exposed here.
"""

import json
from contextlib import closing

from bridge import butler, sender, store, team
from bridge.butler_memory import LINKS

PAGE = 24
# These cues only promote an entry. Every public message stays available in All.
_CUES = ("report", "finding", "analysis", "rollback", "migration", "data loss", "breaking change")
_REPORTS = " AND (e.type NOT IN ('text','result') OR " + " OR ".join(
    f"e.payload LIKE '%{cue}%'" for cue in _CUES) + ")"
_BASE = """
 FROM links l CROSS JOIN events e ON e.session_id=l.session
 LEFT JOIN butler_seen s ON s.butler=? AND s.session=e.session_id AND s.seq=e.seq
 WHERE e.type IN ('text','result','report','figure','data','design','diff')
"""
# The result often repeats the last text verbatim. Keep the original in place,
# including its read state, even if the finishing event arrives a poll later.
_VISIBLE = """
 AND (e.type NOT IN ('text','result') OR
      length(trim(coalesce(json_extract(e.payload,'$.text'),json_extract(e.payload,'$.result'),'')))>0)
 AND (e.type!='result' OR json_extract(e.payload,'$.result') IS NOT
      (SELECT json_extract(p.payload,'$.text') FROM events p WHERE p.session_id=e.session_id
       AND p.type='text' AND p.turn_id=e.turn_id AND p.seq<e.seq ORDER BY p.seq DESC LIMIT 1))
"""


def important(ev):
    if ev.get("type") not in ("text", "result"):
        return False
    words = str(ev.get("text") or ev.get("result") or "").casefold()
    return any(cue in words for cue in _CUES)


def _query(fields):
    return LINKS + " SELECT " + fields + _BASE


def summary(bid):
    """Show the newest important unread entry, even after clearing its task."""
    with closing(store._connect()) as c:
        args = (bid, bid, bid)
        # Stop on the first unread update per task, even with years of messages.
        n = c.execute(LINKS + """ SELECT count(DISTINCT l.id) FROM links l WHERE EXISTS (
                    SELECT 1 FROM events e LEFT JOIN butler_seen s ON s.butler=? AND s.session=e.session_id
                    AND s.seq=e.seq WHERE e.session_id=l.session AND s.seq IS NULL
                    AND e.type IN ('text','result','report','figure','data','design','diff')""" + _VISIBLE + ")",
                      args).fetchone()[0]
        out = {"unread": n}
        if n:
            row = c.execute(_query("l.seq,e.type,e.payload") + " AND s.seq IS NULL" + _REPORTS + _VISIBLE
                            + " ORDER BY e.rowid DESC LIMIT 1", args).fetchone()
            if row:
                e = json.loads(row["payload"])
                title = e.get("title") or e.get("caption") or e.get("text") or e.get("result") or row["type"]
                out["highlight"] = f"#{row['seq']} · " + " ".join(str(title).split())[:140]
        return out


def _output(row):
    ev, kind = json.loads(row["payload"]), row["type"]
    body = ev.get("text") or ev.get("result") or ev.get("snapshot") or ev.get("summary") or ev.get("caption") or ""
    if not isinstance(body, str):
        body = ""
    return {"id": row["rowid"], "seq": row["seq"], "turn": row["turn_id"], "at": row["ts"],
            "session": row["session_id"], "task": row["number"], "title": row["title"], "kind": kind,
            "heading": ev.get("title") or "", "path": ev.get("path") if kind == "report" else None,
            "body": body, "read": bool(row["seen"])}


def page(b, *, before=0, query="", mode="", task=None, session=None):
    bid = b["id"]
    sql = _query("e.rowid,e.seq,e.turn_id,e.ts,e.session_id,l.seq AS number,l.title,e.type,e.payload,s.seq AS seen")
    args = [bid] * 3
    if before:
        sql += " AND e.rowid<?"
        args.append(before)
    if task:
        sql += " AND l.id=?"
        args.append(task)
    if session:
        sql += " AND l.session=?"
        args.append(session)
    if mode == "unread":
        sql += " AND s.seq IS NULL"
    if mode == "reports":
        sql += _REPORTS
    elif mode == "highlights":
        sql += _REPORTS + " AND s.seq IS NULL"
    query = query.strip().casefold()
    out, size = [], 0
    with closing(store._connect()) as c:
        for row in c.execute(sql + _VISIBLE + " ORDER BY e.rowid DESC", args):
            item = _output(row)
            if query and query not in " ".join((f"#{item['task']}", item["title"], item["heading"],
                                                item["path"] or "", item["body"])).casefold():
                continue
            if len(out) >= PAGE or size > 200000:
                return {"items": out, "before": out[-1]["id"]}
            out.append(item)
            size += len(item["body"])
    return {"items": out}


def read(b, ids):
    if not isinstance(ids, list) or not ids or len(ids) > PAGE or any(
            type(i) is not int or not 0 < i < 2**63 for i in ids):
        raise butler.Refused("Name the updates you read.")
    bid = b["id"]
    with closing(store._connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        rows = c.execute(_query("e.session_id,e.seq") + " AND e.rowid IN (" + ",".join("?" for _ in ids) + ")",
                         [bid] * 3 + ids).fetchall()
        if len(rows) != len(set(ids)):
            raise butler.Refused("An update no longer belongs to this board.")
        c.executemany("INSERT OR IGNORE INTO butler_seen VALUES(?,?,?)", [(bid, *r) for r in rows])
        c.commit()
    butler._publish(bid)
    return {"ok": True}


def get(b, before, query, mode):
    if not b:
        return {"error": "No such chat."}, 404
    if butler._remote(b):
        from urllib.parse import urlencode
        params = urlencode(dict(session=b["id"], before=before, query=query, mode=mode))
        return butler._forward(b, "GET", "butler/updates?" + params)
    if not butler.is_butler(b):
        return {"error": "This chat isn't a Butler."}, 400
    try:
        before = int(before or 0)
        if not 0 <= before < 2**63:
            raise ValueError
    except ValueError:
        return {"error": "Invalid update cursor."}, 400
    return page(b, before=before, query=query or "", mode=mode), 200


def inspect(b, a):
    """Page the current attempt's evidence. The client cannot invent a session id."""
    t = butler.find(b["id"], str(a.get("task") or ""), history=True)
    sid = t.get("session")
    r = butler.view_task(t)
    last = store.last_turn(sid) if sid else None
    try:
        before = int(a.get("before") or 0)
        if not 0 <= before < 2**63:
            raise ValueError
    except (ValueError, TypeError):
        raise butler.Refused("Use the previous page's before value.") from None
    output = page(b, task=t["id"], before=before, query=str(a.get("query") or ""))
    updates = []
    for item in output["items"]:
        updates.append({**item, "body": team.redact(item["body"])[0][:4000]})
        if sum(len(i["body"]) for i in updates) > 16000:
            output["before"] = item["id"]
            break
    instructions = []
    if sid:
        with closing(store._connect()) as c:
            checks = sender.checks_of(c, sid)
            for rec in c.execute("SELECT prompt AS text,COALESCE(said_at,started) AS at,sent_by FROM turns WHERE session_id=? "
                                  "UNION ALL SELECT json_extract(payload,'$.text'),COALESCE(json_extract(payload,'$.said_at'),ts),json_extract(payload,'$.sent_by') "
                                  "FROM events WHERE session_id=? AND type='steer' ORDER BY at DESC", (sid, sid)):
                if len(instructions) == 8:
                    break
                # A check report is a result, not an instruction: butler_changes and the chat keep it.
                # So is a check that gave none, or was cut off: only its sender says so.
                if (rec["sent_by"] or "").startswith(sender.CHECKS_BY) or (rec["text"] or "").startswith(sender.CHECKS) \
                        and sender.who(rec["sent_by"], rec["text"], checks) == sender.MACHINE:
                    continue
                instructions.append(team.redact(rec["text"] or "")[0][:1200])
    return {"task": t["seq"], "goal": t["title"], "brief": team.redact(t["brief"])[0],
            "instructions_latest_first": instructions, "session": sid, "state": r["live"],
            "turn": last["id"] if last else None, "status": last["status"] if last else None,
            "result": team.redact((last or {}).get("result") or "")[0][:16000],
            "cards": [{k: v for k, v in card.items() if k not in ("input", "detail", "cmd", "explain")} for card in r["cards"]],
            "branch": r["branch"], "pr": r["pr"], "updates": updates, "before": output.get("before")}
