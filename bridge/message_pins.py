"""Private dashboard bookmarks. Keep only a reference, never a second copy of
the conversation. A prompt has no event (NULL over HTTP, -1 in the key).
Journal sequences are session-wide and survive paging, unlike a row index.
"""

import json
import time
from contextlib import closing

from bridge import butler_quiet, store


def _question(e, reply):
    """Keep the request and its eventual answer together. Only public selections
    and notes belong here. A secret or permission response is a different event."""
    blocks = []
    answers = [a for a in reply.get("answers") or [] if isinstance(a, dict)]
    for q in e.get("questions") or []:
        if not isinstance(q, dict):
            continue
        lines = [str(q.get("question") or q.get("header") or "")]
        for o in q.get("options") or []:
            if isinstance(o, dict):
                lines.append("- " + " — ".join(str(v) for v in (o.get("label"), o.get("description")) if v))
        # Headers may repeat, so consume each matching reply in order.
        a = next((a for a in answers if a.get("header") == q.get("header")), None)
        if a:
            answers.remove(a)
            choice = ", ".join(map(str, a.get("labels") or []))
            words = " — ".join(str(v) for v in (choice, a.get("notes")) if v)
            if words:
                lines.append("\n**Your answer**  \n" + words)
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)


def _resolve(c, session, keys):
    """Look up just the selected rows, even in a multi-month chat. Native chats
    have no SQLite journal, so use the same JSONL reader as the chat for those."""
    sid = session["id"]
    native = session.get("origin") in ("vscode", "terminal") or (
        session.get("claude_session_id") and not c.execute(
            "SELECT 1 FROM turns WHERE session_id=? LIMIT 1", (sid,)).fetchone())
    if native:
        from bridge.miniapp.server import transcript_for
        data = transcript_for(session)
        turns = {t["id"]: t for t in data["turns"]}
        events = {(e["turn_id"], e["seq"]): e for e in data["events"]}

    replies = quiet = None
    for turn, seq in keys:
        if seq == -1:
            if native:
                t = turns.get(turn)
            else:
                row = c.execute("SELECT prompt,started,attachments FROM turns WHERE session_id=? AND id=?",
                                (sid, turn)).fetchone()
                if not row:
                    continue
                t = dict(row)
                t["attachments"] = store.attachment_paths(turn, t["attachments"])
            if t:
                yield dict(turn=turn, seq=None, kind="prompt", text=t["prompt"], at=t["started"],
                           attachments=t.get("attachments") or [])
            continue

        if native:
            e = events.get((turn, seq))
        else:
            row = c.execute("SELECT payload,ts FROM events WHERE session_id=? AND seq=? AND turn_id=? "
                            "AND type IN ('steer','text','result','question')", (sid, seq, turn)).fetchone()
            e = dict(json.loads(row["payload"]), at=row["ts"]) if row else None
        if not e or e["type"] not in ("steer", "text", "result", "question"):
            continue
        kind = e["type"]
        text = e.get("result" if kind == "result" else "text")
        if not native and kind in ("text", "result") and butler_quiet.QUIET in (text or ""):
            if quiet is None:
                quiet = butler_quiet.follows(c, sid)
            if turn in quiet:
                text = butler_quiet.strip(text)
        images = e.get("images") if kind == "steer" else None
        if kind == "question":
            if replies is None:
                # Indexed by session and type. Read this once, and only for a pinned question.
                rows = (data["events"] if native else
                        (dict(json.loads(r["payload"]), turn_id=r["turn_id"]) for r in c.execute(
                            "SELECT turn_id,payload FROM events WHERE session_id=? AND type='question_answered'",
                            (sid,))))
                replies = {(r["turn_id"], r["request_id"]): r for r in rows
                           if r.get("type") == "question_answered" and r.get("request_id")}
            reply = replies.get((turn, e.get("request_id")), {})
            text = _question(e, reply)
            images = reply.get("images")
        if (isinstance(text, str) and text) or images:
            yield dict(turn=turn, seq=seq, kind=kind, text=text or "", at=e.get("at"),
                       attachments=images or [])


def read(session: dict) -> list[dict]:
    with closing(store._connect()) as c:
        keys = c.execute("SELECT turn_id,seq FROM message_pins WHERE session_id=? "
                         "ORDER BY pinned DESC, rowid DESC", (session["id"],)).fetchall()
        return list(_resolve(c, session, keys)) if keys else []


def set_pinned(session: dict, turn: str, seq: int | None, pinned: bool) -> bool:
    """Explicit on/off makes retries safe, including removing a stale bookmark."""
    key = (turn, -1 if seq is None else seq)
    with closing(store._connect()) as c:
        if pinned and not next(_resolve(c, session, [key]), None):
            return False
        args = (session["id"], *key)
        if pinned:
            c.execute("INSERT OR IGNORE INTO message_pins SELECT ?,?,?,? "
                      "WHERE EXISTS (SELECT 1 FROM sessions WHERE id=?)",
                      (*args, time.time(), session["id"]))
        else:
            c.execute("DELETE FROM message_pins WHERE session_id=? AND turn_id=? AND seq=?", args)
        return True
