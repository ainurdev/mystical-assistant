"""Keep a working set on the board without losing the trail through old jobs.

Make space only when filing or restoring work, in the same transaction. The
existing cleared flag keeps old clients, Retro, attempts and Updates in agreement.
Failures and unresolved work stay visible unless a human explicitly clears them.
Restoring a row is deliberately separate from sending an instruction to an agent.
"""
import time
from contextlib import closing

from bridge import butler, butler_activity, butler_continuity, butler_journal, butler_memory, butler_updates, store, team

WORKING_SET = 60
RECENT = 20


def make_room(c, bid, incoming, keep=()):
    """Under BEGIN IMMEDIATE. Caller rolls back if the new batch doesn't fit."""
    rows = c.execute("SELECT id,state,after,session FROM butler_tasks WHERE butler=? AND cleared=0 "
                     "ORDER BY updated DESC,seq DESC", (bid,)).fetchall()
    target = min(WORKING_SET, butler.MAX_TASKS)
    total = len(rows) + incoming
    if total <= target:
        return
    protected = set(keep) | butler_continuity.protected(c, bid)
    protected.update(t["after"] for t in rows if t["state"] in butler.OPEN)
    finished = [t for t in rows if t["state"] == "done"]
    # Don't hide recent work just to hit the soft target. At the hard limit
    # retain as many recent rows as fit, even on a small installation.
    from bridge import runner
    for index, t in enumerate(reversed(finished)):
        if total <= target or (len(finished) - index <= RECENT and total <= butler.MAX_TASKS):
            break
        if t["id"] in protected or (t["session"] and runner.live_job(t["session"])):
            continue
        if c.execute("""SELECT 1 FROM events e LEFT JOIN butler_seen s
                     ON s.butler=? AND s.session=e.session_id AND s.seq=e.seq
                     WHERE e.session_id IN (SELECT ? UNION SELECT session FROM butler_attempts WHERE task=?)
                     AND s.seq IS NULL AND e.type IN ('text','result','report','figure','data','design','diff')"""
                     + butler_updates._REPORTS + butler_updates._VISIBLE + " LIMIT 1",
                     (bid, t["session"], t["id"])).fetchone():
            continue
        c.execute("UPDATE butler_tasks SET cleared=1 WHERE id=?", (t["id"],))
        total -= 1
    if total > butler.MAX_TASKS:
        raise butler.Refused(f"A Butler keeps at most {butler.MAX_TASKS} visible tasks. Review unread findings "
                             "and commitments or ask the owner to clear finished tasks first.")


def reopen(b, a):
    """Make a task addressable by tell again. No duplicate child, retry or implicit consent."""
    bid = b["id"]
    task = str(a.get("task") or "").lstrip("#")
    if not task.isascii() or not task.isdigit() or len(task) > 18:
        raise butler.Refused("Use the exact task number from butler_search_tasks.")
    with closing(store._connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        row = c.execute("SELECT * FROM butler_tasks WHERE butler=? AND seq=?", (bid, int(task))).fetchone()
        if not row:
            raise butler.Refused("No such task on this board.")
        if row["cleared"]:
            make_room(c, bid, 1)
            c.execute("UPDATE butler_tasks SET cleared=0,updated=? WHERE id=?", (time.time(), row["id"]))
        c.commit()
    if row["cleared"]:
        butler_activity.note(bid, "reopened", dict(row))
    butler._publish(bid)
    return {"task": row["seq"], "session": row["session"], "state": row["state"], "started_work": False}


def search(b, a):
    """Keyset page by stable task number. Search attempts too, including report filenames."""
    bid = b["id"]
    q = butler_memory.clean(a.get("query")).casefold()
    before = butler_journal.number(a.get("before", 2**63 - 1))
    sql = "SELECT * FROM butler_tasks WHERE butler=? AND seq<?"
    if a.get("archived"):
        sql += " AND cleared=1"
    items = []
    with closing(store._connect()) as c:
        choices = {r["task"] for r in butler_memory.records(c, bid)
                   if q and q in (r["topic"] + " " + r["quote"]).casefold()} if q else set()
        for row in c.execute(sql + " ORDER BY seq DESC", (bid, before)):
            info = " ".join(str(row[k] or "") for k in ("title", "project", "brief", "note"))
            match = None
            if (q and q != f"#{row['seq']}" and row["id"] not in choices
                    and q not in team.redact(info)[0].casefold()):
                for event in c.execute(f"""SELECT e.* FROM events e
                    WHERE session_id IN (SELECT ? UNION SELECT session FROM butler_attempts WHERE task=?)
                    AND e.type IN {butler_journal._PUBLIC} ORDER BY e.rowid DESC""", (row["session"], row["id"])):
                    item = butler_journal._event(event, len(event["payload"]))
                    if q in " ".join(item.get(k, "") for k in ("body", "title", "path")).casefold():
                        match = item["source"]
                        break
                if not match:
                    continue
            if len(items) == butler_journal.PAGE:
                return {"items": items, "before": items[-1]["task"]}
            item = {"task": row["seq"], "title": butler_journal.short(row["title"]), "state": row["state"],
                    "archived": bool(row["cleared"]), "session": row["session"],
                    "outcome": butler_journal.short(row["note"])}
            if match:
                item["source"] = match
            items.append(item)
    return {"items": items}
