"""Memory scoped to one Butler. A source is a real utterance, never a model's summary.

The journal is the source of truth. Recall also searches unindexed human messages,
so it works on an existing board. Recorded facts keep the owner's exact words and
their scope. An explicit replacement retires an older fact without rewriting history.
No remembered decision grants permission or directly answers a live card.

Whose words a message holds is bridge/sender.py's to say. An automatic one is never a source,
and a fact recorded from one stops counting. One that can't be told apart isn't a source
either, but it still stops an older answer from being used: it may be a correction.

Which came last goes by when each was said (sender.py's said_at), not by when its turn ran. A
message without that time shows its start, says `order_unknown`, and settles nothing against
another message of yours.
"""
import json
import re
import uuid
from contextlib import closing

from bridge import butler, sender, store, team

KINDS = ("decision", "commitment", "acknowledged", "completed", "declined", "deferred", "superseded")

# Old attempts and cleared tasks remain discoverable without reappearing on the board.
LINKS = """WITH links AS (
 SELECT id,seq,title,session FROM butler_tasks WHERE butler=? AND session IS NOT NULL
 UNION ALL SELECT t.id,t.seq,t.title,a.session FROM butler_tasks t JOIN butler_attempts a
 ON t.id=a.task WHERE t.butler=? AND a.session IS NOT t.session
)"""


def clean(text):
    return " ".join(str(text or "").split())


def sources(c, bid, query="", key="", task=None, unsure=False):
    """Newest first. Never attribute a Butler's instructions or another agent's reply to the owner.
    `unsure` adds the messages nobody can place, marked so: only for noticing that something newer
    was said, never as evidence."""
    args = [bid, bid, bid]
    where = ""
    if task:
        where += " AND task=?"
        args.append(task)
    if key:
        where += " AND turn=?"
        args.append(key.split(":")[0])
    # A steer can arrive after a different chat started, and a queued prompt can start after
    # a later steer. Sort all messages by when they were said before testing whether an answer has been superseded.
    rows = c.execute(LINKS + """, chats AS (
        SELECT id,seq,session FROM links UNION ALL SELECT NULL,NULL,?
    ), messages AS (
        SELECT t.id turn,t.session_id session,l.id task,l.seq,COALESCE(t.said_at,t.started) at,t.said_at,t.prompt body,
               NULL event,t.sent_by sender,'prompt' kind
        FROM chats l JOIN turns t ON t.session_id=l.session
        UNION ALL
        SELECT e.turn_id,e.session_id,l.id,l.seq,COALESCE(json_extract(e.payload,'$.said_at'),e.ts),
               CASE e.type WHEN 'steer' THEN json_extract(e.payload,'$.said_at') ELSE e.ts END,
               e.payload,e.seq,NULL,e.type
        FROM chats l JOIN events e ON e.session_id=l.session
        WHERE e.type='steer' OR (e.type='question_answered' AND l.id IS NULL)
    ) SELECT * FROM messages WHERE 1""" + where + " ORDER BY at DESC", args)
    checks: dict = {}
    for r in rows:
        source = r["turn"] if r["event"] is None else f"{r['turn']}:{r['event']}"
        if key and key != source:
            continue
        by, said = _said(r)
        if r["session"] not in checks:
            checks[r["session"]] = sender.checks_of(c, r["session"])
        whose = sender.who(by, said, checks[r["session"]])
        if whose == sender.MACHINE or (whose == sender.UNSURE and not unsure):
            continue
        words = clean(sender.words(said))
        if not words:
            continue
        if query in words.casefold():
            yield {"turn": r["turn"], "session": r["session"], "task": r["task"], "seq": r["seq"],
                   "source": source, "text": team.redact(words)[0], "at": r["at"],
                   **({} if r["said_at"] else {"order_unknown": True}),
                   **({"unsure": True} if whose == sender.UNSURE else {})}


def _said(r):
    """(sender, text) of a prompt, a steer or an answered card."""
    if r["kind"] == "prompt":
        return r["sender"], r["body"] or ""
    ev = json.loads(r["body"])
    if r["kind"] == "steer":
        return ev.get("sent_by"), ev.get("text") or ""
    # A child card may have been answered by the Butler. Only a card
    # from the Butler's own chat is evidence of a direct user choice.
    return ev.get("sent_by"), " / ".join(clean(x) for a in ev.get("answers") or [] if isinstance(a, dict)
                                         for x in [*(a.get("labels") or []), a.get("notes")] if x)


def ledger(c, bid):
    """Every recorded fact that still counts, newest first, retired ones too. The one place that decides it:
    recall, the follow-ups and the Retro read this, never the table, so a dropped fact retires nothing anywhere.

    Facts were recorded from check reports while those passed for the owner's words, so each source is
    read again. One whose message is gone stays. `at` is when it was said, and `order_unknown` says
    nobody recorded that: `at` is then only the latest it can have been.
    One indexed lookup per fact and no history: a board poll comes through here (butler_followups.summary)."""
    rows = []
    for m in c.execute("SELECT * FROM butler_memory WHERE butler=?", (bid,)).fetchall():
        m = dict(m)
        turn, _, seq = str(m["source"] or "").partition(":")
        if seq.isdigit():
            # By its chat: events have no index on the turn, and without the chat this read them all.
            r = c.execute("SELECT type kind,payload body,json_extract(payload,'$.said_at') said_at FROM events "
                          "WHERE session_id=(SELECT session_id FROM turns WHERE id=?) AND seq=? AND turn_id=?",
                          (turn, int(seq), turn)).fetchone()
        else:
            r = c.execute("SELECT 'prompt' kind,prompt body,sent_by sender,said_at FROM turns WHERE id=?", (turn,)).fetchone()
        if r:
            # Without the chat's `checks`: they only tell MACHINE from UNSURE, and neither is the owner.
            if sender.who(*_said(r)) != sender.OWNER:
                continue
            if r["said_at"]:
                m["at"] = r["said_at"]
            elif r["kind"] in ("prompt", "steer"):
                m["order_unknown"] = True
        rows.append(m)
    return sorted(rows, key=lambda m: m["at"], reverse=True)


def evidence(b, source):
    if not source or not isinstance(source, str):
        # Say exactly what's missing: "cite a reply" alone left a Butler sure it had
        # passed the answer on, while the child sat on its card (2026-12-19).
        raise butler.Refused("Missing `source`. Call butler_recall with words from the user's answer, "
                             "then call butler_answer again with `source` set to that human message's "
                             "`source` field. The card is still open until you do.")
    with closing(store._connect()) as c:
        row = next(sources(c, b["id"], key=source), None)
    if not row:
        raise butler.Refused("That `source` is not a human reply on this board: use the `source` "
                             "field of a human message butler_recall returned. The card is still open.")
    return row


def records(c, bid):
    rows = ledger(c, bid)
    retired = {r["replaces_id"] for r in rows}
    for r in rows:
        if r["id"] not in retired:
            yield r
    for r in c.execute("SELECT i.id,i.title,i.ref,i.state,i.kind,i.later_until,i.updated,i.picks,i.presets,i.reply,"
                       "i.decision,i.none AS is_none,i.section FROM retro_items i JOIN retros r ON r.id=i.retro "
                       "WHERE r.butler=? AND r.state='submitted' AND i.state IN ('answered','done','later') "
                       "AND i.kind NOT IN ('permission','ack') ORDER BY i.updated DESC", (bid,)):
        from bridge import retro
        ref = json.loads(r["ref"])
        ident = "retro:" + r["id"]
        if ident in retired:
            continue
        if r["state"] == "answered":
            quote = r["decision"] or retro._answer_of(dict(r, picks=json.loads(r["picks"] or "[]"),
                      presets=json.loads(r["presets"] or "[]"), none=r["is_none"]))
            kind = "decision" if r["section"] == "dec" or ref.get("decision") else "answer"
        elif r["state"] == "later":
            kind, quote = "deferred", retro._later_word(r["later_until"])
        else:
            kind, quote = "completed", "Done"
        yield {"id": ident, "task": ref.get("task"), "kind": kind, "topic": r["title"],
               "source": ident, "quote": team.redact(quote)[0][:800], "at": r["updated"]}


def recall(b, a):
    from itertools import islice
    from bridge import butler_followups
    bid, q = b["id"], clean(a.get("query")).casefold()
    task = butler.find(bid, a["task"], history=True)["id"] if a.get("task") else None
    with closing(store._connect()) as c:
        facts = [r for r in records(c, bid) if (not task or r.get("task") in (task, None))
                 and q in (r["topic"] + " " + r["quote"]).casefold()]
        replies = list(islice(sources(c, bid, q, task=task), 12))
    scopes = {t["id"]: f"#{t['seq']} {t['title']}" for t in butler.tasks(bid, history=True)}
    for record in facts:
        record["scope"] = scopes.get(record["task"], "project" if not record["task"] else "former task")
        if record["kind"] == "commitment":
            record["owner"] = "user"
    with closing(store._connect()) as c:
        owed = butler_followups.items(c, bid)
    for record in facts:
        # The owner may have settled it on the board, in no message at all.
        f = next((i for i in owed if record["id"] in i["members"]), None)
        if f:
            record["follow_up"] = {k: f[k] for k in ("id", "state", "result", "until") if f[k]}
    follow_ups = [{"id": f["id"], "owes": f["owes"], "topic": f["title"], "state": f["state"], "result": f["result"],
                   "until": f["until"], "task": f["task"], "scope": scopes.get(f["task"], "project")}
                  for f in owed if (not task or f["task"] in (task, None))
                  and q in (f["title"] + " " + (f["result"] or "")).casefold()][:10]
    for reply in replies:
        at = reply["text"].casefold().find(q)
        start = max(0, at - 180)
        reply["text"] = reply["text"][start:start + 800]
    return {"records": sorted(facts, key=lambda x: x["at"], reverse=True)[:20], "follow_ups": follow_ups,
            "human_messages": replies}


def remember(b, a):
    from bridge import butler_followups
    source = evidence(b, a.get("source"))
    quote, topic, kind = clean(a.get("quote")), clean(a.get("topic"))[:160], a.get("kind")
    if not topic or kind not in KINDS or not quote or len(quote) > 800 or quote not in source["text"]:
        raise butler.Refused("Use a topic, a supported kind and an exact quote of up to 800 characters.")
    task = butler.find(b["id"], a["task"], history=True)["id"] if a.get("task") else source["task"]
    if source["task"] and task != source["task"]:
        raise butler.Refused("Keep this statement with the task where it was made.")
    old = a.get("replaces") or None
    with closing(store._connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        if old:
            prev = next((r for r in records(c, b["id"]) if r["id"] == old), None)
            if source.get("order_unknown"):
                raise butler.Refused("Nobody recorded when this message was said, so it can't be shown to be the later "
                                     "one. Ask the user to confirm, then use that reply.")
            if not prev:
                # A handoff or a saved follow-up is in no ledger. The owner's words close it all the same.
                f = next((i for i in butler_followups.items(c, b["id"]) if i["id"] == old and i["owes"] == "you"
                          and i["kind"] in ("handoff", "saved") and i["state"] != "resolved"), None)
                # Later than your last press on it too: what you said before you saved or reopened it isn't its result.
                prev = f and {"task": f["task"], "at": max(f["at"], f["asks"][-1]["at"]), "kind": "commitment"}
            if not prev or prev["task"] != task or prev["at"] >= source["at"]:
                raise butler.Refused("Replace an active record in the same scope with a later human message.")
            if prev["kind"] in ("commitment", "deferred") and kind == "acknowledged":
                raise butler.Refused("An acknowledgement leaves it open.")
        ident = uuid.uuid4().hex[:16]
        c.execute("INSERT OR IGNORE INTO butler_memory VALUES(?,?,?,?,?,?,?,?,?)",
                  (ident, b["id"], task, topic, kind, source["source"], quote, source["at"], old))
        row = c.execute("SELECT * FROM butler_memory WHERE butler=? AND source=? AND topic=? AND kind=?",
                        (b["id"], source["source"], topic, kind)).fetchone()
        butler_followups.annotate(c, b["id"], row, a)
        c.commit()
    return dict(row)


def brief(b, project, ids):
    if not isinstance(ids, list) or len(ids) > 8 or project != (b.get("project") or "/"):
        raise butler.Refused("Select up to eight decisions for this project.")
    with closing(store._connect()) as c:
        choices = {r["id"]: r for r in records(c, b["id"]) if not r["task"] and r["kind"] == "decision"}
    if any(not isinstance(i, str) or i not in choices for i in ids):
        raise butler.Refused("Only current project decisions from butler_recall can go into a new brief.")
    return "\n\nRelevant decisions (context only, never permission):\n" + "\n".join(
        f"- {choices[i]['topic']}: {choices[i]['quote']}" for i in dict.fromkeys(ids))


def validate_answer(b, task, card, answers, source):
    """Fail closed on paraphrases, partial cards, stale choices and incidental mentions.

    A real button tap still goes straight to the job. The model path accepts only
    a literal answer from the human, scoped by task and, when needed, by header.
    """
    row = evidence(b, source)
    words = row["text"]
    if row["task"] is not None and row["task"] != task["id"]:
        raise butler.Refused("The source concerns a different task.")
    prefix = rf"^(?:for\s+)?(?:task\s*)?#{task['seq']}\b[\s:,-]*"
    if not row["task"] and not re.match(prefix, words, re.I):
        raise butler.Refused("Leave the card open unless the human explicitly names this task.")
    with closing(store._connect()) as c:
        for newer in sources(c, b["id"], unsure=True):
            if newer["source"] == row["source"]:
                continue
            older = newer["at"] < row["at"]
            if older and not row.get("order_unknown"):
                break
            if newer["task"] == task["id"] or (not newer["task"] and newer["session"] == row["session"]):
                if older:       # its start is only the latest it can have been said
                    raise butler.Refused("Nobody recorded when this reply was said, and the user wrote another message "
                                         f"here too ({newer['source']}). Ask the user to confirm this choice.")
                if newer.get("unsure"):
                    raise butler.Refused(f"A newer message ({newer['source']}) starts like an automatic one, but it can't "
                                         "be proven the user didn't write it. Ask the user to confirm this choice.")
                raise butler.Refused("A newer message may have changed this choice. Check it first.")
    words = re.sub(prefix, "", words, count=1, flags=re.I)
    qs = card.get("questions") or []
    if not isinstance(answers, list) or not qs or len(answers) != len(qs):
        raise butler.Refused("Answer each question exactly once or leave the card open.")
    parts = []
    for q, answer in zip(qs, answers):
        header = q.get("header") or q.get("question") or ""
        if not isinstance(answer, dict) or answer.get("header") != header or set(answer) - {"header", "labels", "notes"}:
            raise butler.Refused("Use the exact question headers in order.")
        labels, note = answer.get("labels", []), clean(answer.get("notes"))
        valid = [o["label"] for o in q.get("options") or [] if isinstance(o, dict) and o.get("label")]
        if (not isinstance(labels, list) or any(x not in valid for x in labels)
                or len(set(labels)) != len(labels) or (len(labels) > 1 and not q.get("multiSelect"))
                or (not labels and not note) or (labels and note)):
            raise butler.Refused("An answer must use the exact available choices or a verbatim written reply.")
        choice = ", ".join(re.sub(r"\s*\(recommended\)\s*$", "", x, flags=re.I) for x in labels) or note
        parts.append((header, choice))
    if len(parts) == 1:
        header, choice = parts[0]
        pending = [p for p in getattr(butler._job_of(task), "pending", ()) if p.get("kind") == "question"]
        if len(pending) > 1:
            matches = [p for p in pending if any(clean(q.get("header") or q.get("question")).casefold()
                                                  == header.casefold() for q in p.get("questions") or [])]
            if len(matches) != 1 or not words.casefold().startswith(header.casefold() + ":"):
                raise butler.Refused("Several cards are open. The reply must uniquely identify the question.")
        words = re.sub(rf"^{re.escape(header)}:\s*", "", words, flags=re.I)
        expected = [choice, "use " + choice, "choose " + choice, "pick " + choice]
    else:
        expected = ["; ".join(f"{h}: {v}" for h, v in parts)]
    if clean(words).rstrip(".").casefold() not in [clean(x).rstrip(".").casefold() for x in expected]:
        raise butler.Refused("The source does not explicitly give this answer. Leave the card open.")
