"""A Butler's Retrospective: a catch-up you answer one item at a time.

Why it exists. A Butler that runs a hundred tasks talks a lot, and what it finished, what failed
while you were away, the questions only you can answer and the decisions only you can make scroll
past in its chat (2026-12-17). Asking it "what did I miss?" isn't enough: its context gets compacted,
so its memory misses things too. Spec: docs/superpowers/specs/butler-retrospective.md.

So the facts come from the bridge and the judgment from the Butler:
  - facts(): what the DB knows since `since` — a child's open card (its question or permission),
    a task that failed, parked or stalled, a task that went done, an answer the Butler gave in your
    name, its replies since your last message, and items you set aside for later that are due. Each
    makes an item at once, so the card is never empty and a fact is never lost to compaction.
  - butler_retro (compose()): one Butler turn sharpens those items (a title that reads as news, the
    "why it matters to you" line, the answer type, presets and the one it recommends) and adds the
    decisions and questions buried in its own replies, each citing the turn it comes from. It may ask
    for the source to be copied into the item (`copy`): a turn's answer with its views, frozen here,
    so you answer in the step and never go looking.

You answer on the board (ButlerBoard's Retro): every change is saved here as you make it (save()), so
the dashboard and the Mini App edit one draft. submit() answers the children's cards straight through
their jobs (as butler.respond does), writes the decisions to a ledger, and sends the Butler one
message with everything, as you. Items left open come back in the next retro; Later ones come back
when due, and show on the board meanwhile.

Why not a card in the transcript (the mock had one): a turn's card scrolls away under the next reply,
and the board above the composer is already where the Butler's "needs you" lives. The retro takes the
board's place while it is open.

Not built (shortcut:): there is no per-message read mark, so "replies you haven't read" are the
Butler's turns after your last own message. Telegram gets one "ready" ping with a button to the Mini
App, not one message per item. A copied turn's images stay where the chat keeps them.

Stdlib only. Nothing here raises into a turn.
"""

import base64
import binascii
import json
import os
import re
import sys
import time
import uuid
from contextlib import closing

from bridge import config, store

SECTIONS = ("back", "wait", "dec", "q", "miss", "done")
SECTION_WORD = {"back": "Back from later", "wait": "Waiting on you", "dec": "Decisions", "q": "Open questions",
                "miss": "You may have missed", "done": "Done, you may not know"}
KINDS = ("choice", "multi", "text", "permission", "ack", "action")
STATES = ("open", "answered", "done", "later")
SCOPES = ("since-last", "24h", "open")
OPEN_STATES = ("building", "ready")
SENT_BY = "mystical:retro"   # the ask is Mystical's, so "your last message" (_replies) stays yours
MAX_PRESETS = 6
MAX_ITEMS = 60
EMBED_MAX = 20000
REPLY_MAX = 8000
IMAGES_MAX = 6


class Refused(Exception):
    """Said back to the Butler (its tool) or the user (a route), never raised into a turn."""


def _c():
    return closing(store._connect())  # noqa: SLF001 — the store's own connection


def _id() -> str:
    return uuid.uuid4().hex[:12]


def _j(v, default):
    try:
        return json.loads(v) if v else default
    except (TypeError, ValueError):
        return default


def _retro_row(r) -> dict:
    return dict(r)


def _item_row(r) -> dict:
    d = dict(r)
    for k, dv in (("ref", {}), ("presets", []), ("embed", None), ("picks", []), ("images", [])):
        d[k] = _j(d.get(k), dv)
    d["none"] = bool(d.get("none"))
    return d


# ------- reading ------------------------------------------------------------------------

def latest(butler_id: str) -> "dict | None":
    with _c() as c:
        r = c.execute("SELECT * FROM retros WHERE butler=? ORDER BY seq DESC LIMIT 1", (butler_id,)).fetchone()
    return _retro_row(r) if r else None


def open_retro(butler_id: str) -> "dict | None":
    r = latest(butler_id)
    return r if r and r["state"] in OPEN_STATES else None


def get_retro(rid: str) -> "dict | None":
    with _c() as c:
        r = c.execute("SELECT * FROM retros WHERE id=?", (rid,)).fetchone()
    return _retro_row(r) if r else None


def items(retro_id: str) -> list:
    with _c() as c:
        return [_item_row(r) for r in c.execute("SELECT * FROM retro_items WHERE retro=? ORDER BY ord", (retro_id,))]


def _item(iid: str) -> "dict | None":
    with _c() as c:
        r = c.execute("SELECT * FROM retro_items WHERE id=?", (iid,)).fetchone()
    return _item_row(r) if r else None


def decisions(butler_id: str, limit: int = 50) -> list:
    with _c() as c:
        return [dict(r) for r in c.execute("SELECT * FROM retro_decisions WHERE butler=? ORDER BY at DESC LIMIT ?",
                                           (butler_id, limit))]


def handled(it: dict) -> bool:
    return it.get("state") in ("answered", "done", "later")


def _due(it: dict, now: float) -> bool:
    u = it.get("later_until")
    if u == "next":
        return True
    try:
        return float(u) <= now
    except (TypeError, ValueError):
        return False


def due_later(butler_id: str, now: "float | None" = None) -> list:
    """Items set aside with a time that has come (not "next retro": those wait for the next one)."""
    now = time.time() if now is None else now
    with _c() as c:
        rows = c.execute("SELECT i.* FROM retro_items i JOIN retros r ON r.id=i.retro WHERE r.butler=? AND "
                         "i.state='later' AND i.later_until IS NOT NULL AND i.later_until != 'next'",
                         (butler_id,)).fetchall()
    return [x for x in (_item_row(r) for r in rows) if _due(x, now)]


def summary(butler_id: str) -> "dict | None":
    """The board's line: the open retro's progress, and later items that are due."""
    try:
        r = open_retro(butler_id)
        out = None
        if r:
            its = items(r["id"])
            out = {"id": r["id"], "seq": r["seq"], "state": r["state"], "total": len(its),
                   "handled": sum(1 for i in its if handled(i))}
        due = due_later(butler_id)
        if due:
            out = {**(out or {}), "due": [{"id": i["id"], "title": i["title"], "section": i["section"],
                                           "ref": i["ref"]} for i in due[:20]]}
        return out
    except Exception as e:  # noqa: BLE001 — an old DB without the tables: no retro
        print(f"[retro] summary: {e!r}", file=sys.stderr)
        return None


def view(b: dict, rid: str = "") -> dict:
    """GET butler/retro: the open retro (or the one named, or the latest), its items and counts."""
    r = get_retro(rid) if rid else (open_retro(b["id"]) or latest(b["id"]))
    if not r or r["butler"] != b["id"]:
        return {"retro": None, "items": [], "decisions": decisions(b["id"], 10)}
    its = items(r["id"])
    counts = {s: {"total": 0, "open": 0} for s in SECTIONS}
    for i in its:
        c = counts.setdefault(i["section"], {"total": 0, "open": 0})
        c["total"] += 1
        c["open"] += 0 if handled(i) else 1
    out = {k: r.get(k) for k in ("id", "seq", "since", "scope", "state", "lede", "note", "created", "updated")}
    return {"retro": out, "items": its, "counts": counts, "handled": sum(1 for i in its if handled(i)),
            "total": len(its), "sections": [{"id": s, "word": SECTION_WORD[s]} for s in SECTIONS]}


# ------- the facts -------------------------------------------------------------------------

def _since(b: dict, scope: str) -> "float | None":
    now = time.time()
    if scope == "24h":
        return now - 86400
    if scope == "open":
        return None
    with _c() as c:
        r = c.execute("SELECT created FROM retros WHERE butler=? AND state='submitted' ORDER BY seq DESC LIMIT 1",
                      (b["id"],)).fetchone()
    if r:
        return float(r["created"])
    from bridge import butler
    return (butler.meta(b) or {}).get("since")


def _strip_rec(label: str) -> str:
    return re.sub(r"\s*\(recommended\)\s*$", "", label, flags=re.I)


def _card_item(t: dict, c: dict) -> dict:
    seq = t.get("seq")
    ref = {"task": t["id"], "seq": seq, "session": t.get("session"), "request_id": c.get("request_id"),
           "job": c.get("job_id")}
    embed = {"from": f"#{seq} · {'question' if c.get('kind') == 'question' else 'permission'} card",
             "card": {k: c.get(k) for k in ("kind", "tool_name", "summary", "questions", "input") if c.get(k) is not None}}
    if c.get("kind") == "question":
        qs = [q for q in (c.get("questions") or []) if isinstance(q, dict)]
        q = qs[0] if qs else {}
        if len(qs) == 1 and q.get("options"):
            presets = [{"label": str(o.get("label") or ""), "description": str(o.get("description") or ""),
                        "recommended": "(recommended)" in str(o.get("label") or "").lower()}
                       for o in q["options"] if isinstance(o, dict)]
            return {"section": "wait", "kind": "multi" if q.get("multiSelect") else "choice",
                    "title": str(q.get("question") or f"#{seq} asks")[:300], "body": f"#{seq} {t['title']} asks.",
                    "presets": _order(presets), "ref": ref, "embed": embed, "fact": f"card:{c.get('request_id')}"}
        return {"section": "wait", "kind": "text", "title": f"#{seq} asks {len(qs)} questions" if len(qs) > 1 else
                str(q.get("question") or f"#{seq} asks")[:300], "body": f"#{seq} {t['title']}: answer each in your words.",
                "presets": [], "ref": ref, "embed": embed, "fact": f"card:{c.get('request_id')}"}
    what = c.get("summary") or c.get("tool_name") or "a tool"
    return {"section": "wait", "kind": "permission", "title": f"#{seq} wants to use {what}"[:300],
            "body": f"#{seq} {t['title']} waits on this permission.",
            "presets": [{"label": "Allow once", "description": "It runs this, and asks again next time"},
                        {"label": "Deny", "description": "Say why in the box; the task reads it"}],
            "ref": ref, "embed": embed, "fact": f"card:{c.get('request_id')}"}


def _replies(b: dict) -> list:
    """The Butler's turns since your last own message (shortcut: no read marks; see the docstring)."""
    with _c() as c:
        rows = c.execute("SELECT id, seq, sent_by, started FROM turns WHERE session_id=? ORDER BY seq DESC LIMIT 200",
                         (b["id"],)).fetchall()
    out = []
    for r in rows:
        if not r["sent_by"]:
            break
        out.append(dict(r))
    return list(reversed(out))


def _result(session_id: str, turn_id: str) -> str:
    with _c() as c:
        r = c.execute("SELECT payload FROM events WHERE session_id=? AND turn_id=? AND type='result' "
                      "ORDER BY seq DESC LIMIT 1", (session_id, turn_id)).fetchone()
    return str(_j(r["payload"], {}).get("result") or "") if r else ""


def _first_line(text: str, n: int = 140) -> str:
    for ln in (text or "").splitlines():
        ln = ln.strip().lstrip("#>*- ").strip()
        if ln:
            return ln[:n]
    return ""


def facts(b: dict, since: "float | None", scope: str = "since-last") -> list:
    """What the DB knows: one item dict (no id yet) per thing to catch up on."""
    from bridge import butler, runner
    out: list = []
    status = runner.bridge_status(b["chat_id"]) if b.get("chat_id") is not None else {}
    changed = (lambda t: True) if since is None else (lambda t: (t.get("updated") or 0) >= since)
    for t in butler.tasks(b["id"]):
        try:
            r = butler.view_task(t, status, git=False)
        except Exception as e:  # noqa: BLE001 — one task that can't be read leaves the rest
            print(f"[retro] task {t['id']}: {e!r}", file=sys.stderr)
            continue
        for card in r.get("cards") or []:
            out.append(_card_item(t, card))
        ref = {"task": t["id"], "seq": t["seq"], "session": t.get("session")}
        note = (t.get("note") or "").strip()
        if not changed(t):
            continue
        if r.get("live") in ("parked", "stalled") and not r.get("cards"):
            word = "sat on the usage limit" if r["live"] == "parked" else "stopped moving"
            out.append({"section": "miss", "kind": "ack", "title": f"#{t['seq']} {word}", "body": t["title"],
                        "ref": ref, "fact": f"task:{t['id']}:{r['live']}"})
        elif t["state"] == "failed":
            out.append({"section": "miss", "kind": "ack", "title": f"#{t['seq']} failed: {t['title']}",
                        "body": note, "ref": ref, "fact": f"task:{t['id']}:failed"})
        elif t["state"] == "done" and scope != "open":
            out.append({"section": "done", "kind": "ack", "title": t["title"], "body": note, "ref": ref,
                        "fact": f"task:{t['id']}:done"})
        if note.startswith("The Butler answered its question"):
            out.append({"section": "miss", "kind": "ack", "title": f"The Butler answered #{t['seq']}'s question for you",
                        "body": note, "ref": ref, "fact": f"answered:{t['id']}"})
    reps = _replies(b)
    if reps and scope != "open":
        lines = [f"- {_first_line(_result(b['id'], x['id']))}" for x in reps[-8:]]
        out.append({"section": "miss", "kind": "ack",
                    "title": f"{len(reps)} {'reply' if len(reps) == 1 else 'replies'} since your last message",
                    "body": "\n".join(x for x in lines if x.strip() != "-"), "ref": {"turns": [x["id"] for x in reps]},
                    "fact": f"replies:{reps[-1]['id']}"})
    return out


def _carried(b: dict) -> list:
    """Items from earlier retros that come back: set for later and due (or "next retro"), and those you
    left untouched in the last one."""
    now = time.time()
    with _c() as c:
        rows = c.execute("SELECT i.* FROM retro_items i JOIN retros r ON r.id=i.retro WHERE r.butler=? AND "
                         "r.state IN ('submitted','dismissed') AND i.state IN ('later','open')",
                         (b["id"],)).fetchall()
    out = []
    for x in (_item_row(r) for r in rows):
        if x["state"] == "later" and not _due(x, now):
            continue
        if x["ref"].get("request_id") and x["section"] == "wait":
            continue                                   # a card is read fresh from its job, or it's gone
        keep = {k: x[k] for k in ("kind", "title", "body", "why", "ref", "presets", "embed", "reply", "images")}
        out.append({**keep, "section": "back" if x["state"] == "later" else x["section"], "carried": x["id"],
                    "fact": x.get("fact") or f"item:{x['id']}"})
    return out


# ------- making one -------------------------------------------------------------------------

def _order(presets: list) -> list:
    """The recommended preset first, as the question card has it."""
    rec = [p for p in presets if p.get("recommended")]
    return rec[:1] + [p for p in presets if p not in rec[:1]]


def _insert(c, rid: str, ord_: int, it: dict, source: str) -> str:
    iid = _id()
    c.execute("INSERT INTO retro_items (id, retro, ord, section, kind, title, body, why, ref, presets, embed, source, "
              "fact, state, reply, images, updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
              (iid, rid, ord_, it["section"], it["kind"], str(it.get("title") or "")[:300],
               str(it.get("body") or "")[:4000], str(it.get("why") or "")[:500], json.dumps(it.get("ref") or {}),
               json.dumps(it.get("presets") or []), json.dumps(it["embed"]) if it.get("embed") else None, source,
               it.get("fact"), "open", str(it.get("reply") or ""), json.dumps(it.get("images") or []), time.time()))
    return iid


def _sort_key(it: dict) -> int:
    return SECTIONS.index(it["section"]) if it["section"] in SECTIONS else len(SECTIONS)


def start(b: dict, scope: str = "since-last") -> dict:
    """POST butler/retro/start: the facts now, the Butler's view in one turn. One open retro at a time."""
    if scope not in SCOPES:
        raise Refused(f"scope: one of {', '.join(SCOPES)}.")
    have = open_retro(b["id"])
    if have:
        return view(b, have["id"])
    since = _since(b, scope)
    fresh = facts(b, since, scope)
    seen = {f.get("fact") for f in fresh}
    back = [x for x in _carried(b) if x.get("fact") not in seen]
    found = sorted(back + fresh, key=_sort_key)[:MAX_ITEMS]
    now = time.time()
    rid = _id()
    with _c() as c:
        seq = (c.execute("SELECT COALESCE(MAX(seq), 0) FROM retros WHERE butler=?", (b["id"],)).fetchone()[0] or 0) + 1
        c.execute("INSERT INTO retros (id, butler, seq, since, scope, state, lede, note, created, updated) "
                  "VALUES (?,?,?,?,?,?,?,?,?,?)",
                  (rid, b["id"], seq, since, scope, "building" if found else "ready", "",
                   "" if found else "nothing", now, now))
        for k, it in enumerate(found):
            _insert(c, rid, k, it, "fact")
        carried = [x["carried"] for x in back if x.get("carried")]
        if carried:
            c.execute(f"UPDATE retro_items SET state='carried', updated=? WHERE id IN ({','.join('?' * len(carried))})",
                      (now, *carried))
    if found:
        _ask_butler(b, rid, seq, since)
    _publish(b["id"])
    return view(b, rid)


def _when(ts: "float | None") -> str:
    if not ts:
        return "the start"
    return time.strftime("%a %d %b %H:%M", time.localtime(ts))


def _prompt(b: dict, rid: str, seq: int, since: "float | None") -> str:
    its = items(rid)
    facts_txt = "\n".join(f"- {i['id']} [{i['section']}] {i['title']}" + (f" — {_first_line(i['body'], 200)}" if i["body"] else "")
                          for i in its)
    with _c() as c:
        rows = c.execute("SELECT id, started FROM turns WHERE session_id=? AND started>=? ORDER BY seq DESC LIMIT 40",
                         (b["id"], since or 0)).fetchall()
    turns = "\n".join(f"- {r['id']}: {_first_line(_result(b['id'], r['id']), 120)}" for r in reversed(rows)) or "(none)"
    return (f"[mystical] The user asked for a retrospective (retro {rid}, #{seq}): a catch-up since {_when(since)}. "
            "The bridge already read these facts from its DB; each is an item on the card the user is looking at:\n\n"
            f"{facts_txt}\n\nYour replies in this chat since then (turn id: first line):\n{turns}\n\n"
            f"Call butler_retro once, with retro \"{rid}\":\n"
            "- lede: two or three sentences on what matters most, for the user, in plain words.\n"
            "- items: for each fact worth sharpening, {fact: <its id>, title (one line that reads as news), why "
            "(one line: why it matters to the user), kind, presets, copy}. Leave a fact out and it stays as it is.\n"
            "- Then add what no fact covers: decisions only the user can make (section dec) and questions you asked "
            "them that are still open (section q), from your replies above. Each needs ref {turn: <turn id>} or "
            "ref {task: \"#N\"}.\n"
            "- kind is how the user answers: choice (one preset), multi (several), text (no sensible presets: they "
            "type it), action (they do something: Done), ack (just so they know). Give 2-4 presets with a "
            "description each and mark the one you recommend; it is shown first.\n"
            "- copy: \"turn\" copies that turn's answer (its text, tables, images and views) into the item, so the "
            "user answers it there and never goes looking. Use it whenever the item needs the source to be "
            "answered. A card (section wait) carries its card already.\n"
            "Then reply in one line. Don't repeat the items in your reply: the user reads them on the card.")


def _ask_butler(b: dict, rid: str, seq: int, since: "float | None") -> None:
    try:
        from bridge import queue_manager
        text = f"↺ Retrospective requested · since {_when(since)}"
        queue_manager.enqueue(b["id"], text=text, prompt=_prompt(b, rid, seq, since), images=[], model=None,
                              effort=None, permission_mode=None, width=None, sel=[], surface="retro",
                              chat_id=b["chat_id"], project=b.get("cwd") or b.get("project") or "",
                              sent_by=SENT_BY, sent_why=f"retro {rid}")
    except Exception as e:  # noqa: BLE001 — the facts stand alone
        print(f"[retro] ask {rid}: {e!r}", file=sys.stderr)
        _ready(rid, "The Butler couldn't be asked; these are the facts.")


def _ready(rid: str, note: str = "") -> None:
    with _c() as c:
        c.execute("UPDATE retros SET state='ready', note=CASE WHEN ?='' THEN note ELSE ? END, updated=? "
                  "WHERE id=? AND state='building'", (note, note, time.time(), rid))


def turn_ended(butler_id: str) -> None:
    """The Butler's turn ended: a retro it didn't compose is ready with the facts alone."""
    try:
        r = open_retro(butler_id)
        last = store.last_turn(butler_id) or {}
        if r and r["state"] == "building" and r["id"] in str(last.get("sent_why") or "") + str(last.get("prompt") or ""):
            _ready(r["id"], "The Butler didn't add its view; these are the facts.")
            _publish(butler_id)
            _ping(butler_id, r["id"])
    except Exception as e:  # noqa: BLE001
        print(f"[retro] turn_ended: {e!r}", file=sys.stderr)


# ------- the Butler's view -----------------------------------------------------------------

def _presets(raw, recommended: str = "") -> list:
    if not isinstance(raw, list):
        return []
    out = []
    for p in raw[:MAX_PRESETS]:
        if isinstance(p, str):
            p = {"label": p}
        if not isinstance(p, dict) or not str(p.get("label") or "").strip():
            continue
        lab = str(p["label"]).strip()[:120]
        out.append({"label": lab, "description": str(p.get("description") or "")[:240],
                    "recommended": bool(p.get("recommended")) or (bool(recommended) and lab == recommended)})
    seen = False
    for p in out:              # one recommendation at most
        p["recommended"], seen = p["recommended"] and not seen, seen or p["recommended"]
    return _order(out)


def _copy_turn(session_id: str, turn_id: str, label: str) -> "dict | None":
    md = _result(session_id, turn_id)
    views = [e["ev"] for e in store.data_events(session_id) if e["turn"] == turn_id][:6]
    if not md and not views:
        return None
    return {"from": label, "md": md[:EMBED_MAX], "views": views, "session": session_id, "turn": turn_id}


def _turn_in(session_id: str, turn_id: str) -> bool:
    with _c() as c:
        return c.execute("SELECT 1 FROM turns WHERE id=? AND session_id=?", (turn_id, session_id)).fetchone() is not None


def _ref(b: dict, raw) -> dict:
    """A Butler item's source, checked: a task on this board, or a turn in this chat."""
    from bridge import butler
    raw = raw if isinstance(raw, dict) else {}
    out: dict = {}
    if raw.get("task"):
        try:
            t = butler.find(b["id"], str(raw["task"]))
        except butler.Refused as e:
            raise Refused(str(e)) from None
        out.update(task=t["id"], seq=t["seq"], session=t.get("session"))
    if raw.get("turn"):
        tid = str(raw["turn"])
        sess = out.get("session") if out.get("session") and _turn_in(out["session"], tid) else b["id"]
        if not _turn_in(sess, tid):
            raise Refused(f"No turn {tid} in this chat. Cite one from the list you were given.")
        out.update(turn=tid, turn_session=sess)
    return out


def compose(b: dict, a: dict) -> str:
    """butler_retro: the Butler's view, merged into the open retro."""
    rid = str(a.get("retro") or "")
    r = get_retro(rid) if rid else open_retro(b["id"])
    if not r or r["butler"] != b["id"]:
        raise Refused("No such retro here. The [mystical] message names it.")
    if r["state"] not in OPEN_STATES:
        raise Refused(f"Retro #{r['seq']} is {r['state']} already.")
    rows = a.get("items") or []
    if not isinstance(rows, list):
        raise Refused("items: a list.")
    have = {i["id"]: i for i in items(r["id"])}
    by_fact = {i.get("fact"): i for i in have.values() if i.get("fact")}
    news, edits = [], []
    for n, x in enumerate(rows, 1):
        if not isinstance(x, dict):
            raise Refused(f"Item {n}: an object.")
        fact = str(x.get("fact") or "")
        target = have.get(fact) or by_fact.get(fact) if fact else None
        if fact and not target:
            raise Refused(f"Item {n}: no fact {fact} on this retro.")
        sec = str(x.get("section") or (target or {}).get("section") or "")
        if sec not in SECTIONS:
            raise Refused(f"Item {n}: section is one of {', '.join(SECTIONS)}.")
        kind = str(x.get("kind") or (target or {}).get("kind") or "ack")
        if kind not in KINDS:
            raise Refused(f"Item {n}: kind is one of {', '.join(KINDS)}.")
        if target and target["ref"].get("request_id"):
            kind, sec = target["kind"], target["section"]          # a card answers as the card does
        ref = dict((target or {}).get("ref") or {})
        if x.get("ref"):
            ref.update(_ref(b, x["ref"]))
        if not target and sec in ("dec", "q") and not (ref.get("turn") or ref.get("task")):
            raise Refused(f"Item {n}: a decision or question needs ref {{turn}} or {{task}}.")
        title = str(x.get("title") or (target or {}).get("title") or "").strip()
        if not title:
            raise Refused(f"Item {n}: a title.")
        presets = (target or {}).get("presets") or []
        if "presets" in x and not (target and target["ref"].get("request_id")):
            presets = _presets(x.get("presets"), str(x.get("recommended") or ""))
        elif x.get("recommended") and presets:
            presets = _order([{**p, "recommended": _strip_rec(p["label"]) == _strip_rec(str(x["recommended"]))}
                              for p in presets])
        if kind in ("choice", "multi") and not presets:
            kind = "text"
        embed = (target or {}).get("embed")
        if x.get("copy") == "turn":
            tid, sess = ref.get("turn"), ref.get("turn_session") or ref.get("session") or b["id"]
            if not tid and ref.get("session"):
                last = store.last_turn(ref["session"]) or {}
                tid, sess = last.get("id"), ref["session"]
            got = _copy_turn(sess, tid, f"#{ref['seq']} · its answer" if ref.get("seq") and sess != b["id"]
                             else "the Butler's reply") if tid else None
            if not got:
                raise Refused(f"Item {n}: that turn has nothing to copy.")
            embed = got
        it = {"section": sec, "kind": kind, "title": title[:300],
              "body": str(x.get("body") if x.get("body") is not None else (target or {}).get("body") or "")[:4000],
              "why": str(x.get("why") or (target or {}).get("why") or "")[:500], "ref": ref, "presets": presets,
              "embed": embed}
        (edits if target else news).append((target, it))
    if len(have) + len(news) > MAX_ITEMS:
        raise Refused(f"At most {MAX_ITEMS} items: fold the small ones.")
    now = time.time()
    with _c() as c:
        for target, it in edits:
            c.execute("UPDATE retro_items SET section=?, kind=?, title=?, body=?, why=?, ref=?, presets=?, embed=?, "
                      "updated=? WHERE id=?",
                      (it["section"], it["kind"], it["title"], it["body"], it["why"], json.dumps(it["ref"]),
                       json.dumps(it["presets"]), json.dumps(it["embed"]) if it["embed"] else None, now, target["id"]))
        base = len(have)
        for k, (_, it) in enumerate(news):
            _insert(c, r["id"], base + k, it, "butler")
        # The sections' order, then the Butler's own order inside each.
        mine = {t["id"]: n for n, (t, _) in enumerate(edits)}
        all_ = [_item_row(x) for x in c.execute("SELECT * FROM retro_items WHERE retro=?", (r["id"],))]
        all_.sort(key=lambda i: (_sort_key(i), mine.get(i["id"], 1000 + i["ord"])))
        for k, i in enumerate(all_):
            c.execute("UPDATE retro_items SET ord=? WHERE id=?", (k, i["id"]))
        c.execute("UPDATE retros SET state='ready', lede=?, note='', updated=? WHERE id=?",
                  (str(a.get("lede") or r.get("lede") or "")[:1200], now, r["id"]))
    _publish(b["id"])
    _ping(b["id"], r["id"])
    return (f"Retro #{r['seq']} is ready on the user's board: {len(have) + len(news)} items "
            f"({len(edits)} sharpened, {len(news)} added). Reply in one line.")


# ------- your answers -------------------------------------------------------------------------

_EXT = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}


def _save_image(iid: str, n: int, durl: str) -> str:
    header, _, b64 = durl.partition(",")
    mime = header[5:].split(";")[0] if header.startswith("data:") else "image/png"
    if mime not in _EXT:
        raise Refused("Images only: png, jpeg, gif or webp.")
    try:
        raw = base64.b64decode(b64)
    except (binascii.Error, ValueError):
        raise Refused("That image didn't come through.") from None
    if len(raw) > config.UPLOAD_MAX_MB * 1024 * 1024:
        raise Refused(f"An image is at most {config.UPLOAD_MAX_MB} MB.")
    d = os.path.join(config.UPLOAD_DIR, f"retro-{iid}")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, f"{n + 1}-{_id()[:6]}.{_EXT[mime]}")
    with open(p, "wb") as f:
        f.write(raw)
    return p


def save(b: dict, body: dict) -> dict:
    """POST butler/retro/item: one item's draft, saved as you go."""
    it = _item(str(body.get("item") or ""))
    r = get_retro(it["retro"]) if it else None
    if not it or not r or r["butler"] != b["id"]:
        raise Refused("No such item.")
    if r["state"] not in OPEN_STATES and it["state"] != "later":
        raise Refused(f"Retro #{r['seq']} is {r['state']}.")
    kw: dict = {}
    if "state" in body:
        st = str(body["state"])
        if st not in STATES:
            raise Refused(f"state: one of {', '.join(STATES)}.")
        kw["state"] = st
        if st != "later":
            kw["later_until"] = None
    if "picks" in body:
        picks = [int(p) for p in (body.get("picks") or []) if isinstance(p, int) and 0 <= p < len(it["presets"])]
        if it["kind"] not in ("multi",):
            picks = picks[:1]
        kw["picks"] = json.dumps(picks)
    if "none" in body:
        kw["none"] = 1 if body.get("none") else 0
    if "reply" in body:
        kw["reply"] = str(body.get("reply") or "")[:REPLY_MAX]
    if "decision" in body:
        kw["decision"] = str(body.get("decision") or "")[:600] or None
    if "later_until" in body:
        u = body.get("later_until")
        if u == "next":
            kw["later_until"] = "next"
        else:
            try:
                kw["later_until"] = str(float(u))
            except (TypeError, ValueError):
                raise Refused("later_until: a time (epoch seconds) or \"next\".") from None
        kw["state"] = "later"
    imgs = list(it["images"])
    if isinstance(body.get("add_image"), str):
        if len(imgs) >= IMAGES_MAX:
            raise Refused(f"At most {IMAGES_MAX} images on one item.")
        imgs.append(_save_image(it["id"], len(imgs), body["add_image"]))
        kw["images"] = json.dumps(imgs)
    if isinstance(body.get("remove_image"), int) and 0 <= body["remove_image"] < len(imgs):
        imgs.pop(body["remove_image"])
        kw["images"] = json.dumps(imgs)
    if not kw:
        return _item(it["id"]) or it
    kw["updated"] = time.time()
    with _c() as c:
        c.execute(f"UPDATE retro_items SET {', '.join(f'{k}=?' for k in kw)} WHERE id=?", (*kw.values(), it["id"]))
        c.execute("UPDATE retros SET updated=? WHERE id=?", (kw["updated"], r["id"]))
    _publish(b["id"])
    return _item(it["id"]) or it


def _answer_of(it: dict) -> str:
    labels = [_strip_rec(it["presets"][k]["label"]) for k in it["picks"] if k < len(it["presets"])]
    said = "none of these" if it["none"] else ", ".join(labels)
    reply = it["reply"].strip()
    if reply:
        said = f"{said} — {reply}" if said else reply
    return said


def _to_card(it: dict) -> str:
    """A child's card answered from the retro: straight to its job, as butler.respond does."""
    from bridge import butler
    ref = it["ref"]
    job = butler._job_of(ref) if ref.get("session") else None  # noqa: SLF001
    rid = ref.get("request_id")
    if job is None or not any(p.get("request_id") == rid for p in getattr(job, "pending", []) or []):
        return "its card was answered or gone before you sent this"
    card = (it.get("embed") or {}).get("card") or {}
    if it["kind"] == "permission":
        allow = 0 in it["picks"]
        ok = job.respond(rid, behavior="allow" if allow else "deny",
                         message=None if allow else (it["reply"].strip() or None))
        return ("allowed" if allow else "denied") if ok else "its card was answered before you sent this"
    qs = [q for q in (card.get("questions") or []) if isinstance(q, dict)]
    answers = []
    if len(qs) == 1 and it["presets"] and not it["none"]:
        answers.append({"header": qs[0].get("header") or qs[0].get("question") or "",
                        "labels": [it["presets"][k]["label"] for k in it["picks"] if k < len(it["presets"])],
                        "notes": it["reply"].strip() or None})
    else:
        for q in qs or [{}]:
            answers.append({"header": q.get("header") or q.get("question") or "", "labels": [],
                            "notes": it["reply"].strip() or "(no answer)"})
    ok = job.respond(rid, behavior="allow", answers=answers)
    return "answered" if ok else "its card was answered before you sent this"


def _text(r: dict, its: list, card_said: dict) -> str:
    n, h = len(its), sum(1 for i in its if handled(i))
    lines = [f"↺ Retro #{r['seq']} · my answers · {h} of {n} handled (retro {r['id']}; butler_retro_result has it as JSON)"]

    def lab(i: dict) -> str:
        return f"#{i['ref']['seq']} {i['title']}" if i["ref"].get("seq") else i["title"]

    def group(title: str, rows: list) -> None:
        if rows:
            lines.append("")
            lines.append(title)
            lines.extend(rows)
    group("DECISIONS (recorded)", [f"- {lab(i)} → {i.get('decision') or _answer_of(i)}" for i in its
                                   if i["section"] == "dec" and i["state"] == "answered"])
    group("ANSWERS", [f"- {lab(i)} → {_answer_of(i)}" + (f" [{card_said[i['id']]}]" if i["id"] in card_said else "")
                      for i in its if i["section"] != "dec" and i["state"] == "answered" and (i["picks"] or i["none"]
                                                                                          or i["kind"] == "text")])
    group("DONE", [f"- {lab(i)}" for i in its if i["state"] == "done" and i["kind"] == "action"])
    seen = [i for i in its if i["state"] == "done" and i["kind"] != "action"]
    if seen:
        lines += ["", "SEEN (no action): " + "; ".join(lab(i) for i in seen)]
    group("LATER", [f"- {lab(i)} → back {_later_word(i.get('later_until'))}" for i in its if i["state"] == "later"])
    group("REPLIES", [f"- {lab(i)}:\n  " + i["reply"].strip().replace("\n", "\n  ")
                      + (f"\n  [{len(i['images'])} image(s) attached]" if i["images"] else "")
                      for i in its if i["reply"].strip() and not (i["state"] == "answered" and (i["picks"] or i["none"]
                                                                                              or i["kind"] == "text"))])
    left = [i for i in its if not handled(i)]
    if left:
        lines += ["", f"LEFT OPEN ({len(left)}, they come back next retro): " + "; ".join(lab(i) for i in left)]
    return "\n".join(lines)


def _later_word(u) -> str:
    if u == "next":
        return "at the next retro"
    try:
        return time.strftime("%a %d %b %H:%M", time.localtime(float(u)))
    except (TypeError, ValueError):
        return "later"


def submit(b: dict) -> dict:
    """POST butler/retro/submit: cards to their tasks, decisions to the ledger, one message to the Butler."""
    r = open_retro(b["id"])
    if not r:
        raise Refused("No open retro.")
    its = items(r["id"])
    if not any(handled(i) or i["reply"].strip() for i in its):
        raise Refused("Nothing to send yet: answer, mark or set aside at least one item.")
    card_said = {i["id"]: _to_card(i) for i in its if i["ref"].get("request_id") and i["state"] == "answered"}
    now = time.time()
    payload = {"retro": r["id"], "seq": r["seq"], "items": []}
    for i in its:
        o = {"item": i["id"], "section": i["section"], "kind": i["kind"], "title": i["title"], "ref": i["ref"],
             "state": i["state"]}
        if i["picks"]:
            o["picks"] = [_strip_rec(i["presets"][k]["label"]) for k in i["picks"] if k < len(i["presets"])]
        if i["none"]:
            o["none"] = True
        if i["reply"].strip():
            o["reply"] = i["reply"].strip()
        if i["images"]:
            o["images"] = i["images"]
        if i.get("later_until"):
            o["later"] = i["later_until"]
        if i["id"] in card_said:
            o["card"] = card_said[i["id"]]
        if i["section"] == "dec" and i["state"] == "answered":
            o["decision"] = i.get("decision") or _answer_of(i)
        payload["items"].append(o)
    text = _text(r, its, card_said)
    with _c() as c:
        for o in payload["items"]:
            if o.get("decision"):
                c.execute("INSERT INTO retro_decisions (id, butler, retro, item, text, ref, at) VALUES (?,?,?,?,?,?,?)",
                          (_id(), b["id"], r["id"], o["item"], o["decision"], json.dumps(o["ref"]), now))
        c.execute("UPDATE retros SET state='submitted', result=?, updated=? WHERE id=?",
                  (json.dumps(payload), now, r["id"]))
    images = [p for i in its for p in i["images"] if os.path.isfile(p)][:config.UPLOAD_MAX_COUNT]
    try:
        from bridge import queue_manager
        queue_manager.enqueue(b["id"], text=text, prompt=text, images=images, model=None, effort=None,
                              permission_mode=None, width=None, sel=[], surface="retro", chat_id=b["chat_id"],
                              project=b.get("cwd") or b.get("project") or "")
    except Exception as e:  # noqa: BLE001 — the answers are kept; say it
        print(f"[retro] submit {r['id']}: {e!r}", file=sys.stderr)
        raise Refused("Saved, but the message to the Butler didn't go out. Tell it to read butler_retro_result.") from None
    _publish(b["id"])
    return {"ok": True, "sent": text, "cards": card_said}


def dismiss(b: dict) -> dict:
    """POST butler/retro/dismiss: close it unsent; what you left comes back next time."""
    r = open_retro(b["id"])
    if not r:
        raise Refused("No open retro.")
    with _c() as c:
        c.execute("UPDATE retros SET state='dismissed', updated=? WHERE id=?", (time.time(), r["id"]))
    _publish(b["id"])
    return {"ok": True}


def result(b: dict, a: dict) -> str:
    """butler_retro_result: what the user sent, as JSON."""
    rid = str(a.get("retro") or "")
    with _c() as c:
        row = c.execute("SELECT * FROM retros WHERE butler=? AND " + ("id=?" if rid else "state='submitted'")
                        + " ORDER BY seq DESC LIMIT 1", (b["id"], rid) if rid else (b["id"],)).fetchone()
    if not row or not row["result"]:
        raise Refused("No submitted retro" + (f" {rid}." if rid else " yet."))
    return row["result"]


# ------- around it --------------------------------------------------------------------------

def _publish(butler_id: str) -> None:
    try:
        from bridge import butler
        butler._publish(butler_id)  # noqa: SLF001 — the board's own topic
    except Exception:  # noqa: BLE001
        pass


def _ping(butler_id: str, rid: str) -> None:
    """Telegram: one line that it's ready, and a button to the Mini App (one item per message is phase 2)."""
    try:
        if not config.TOKEN:
            return
        b = store.get_session(butler_id) or {}
        chat = b.get("chat_id")
        if not chat:
            return
        v = view(b, rid)
        parts = [f"{v['counts'][s]['open']} {SECTION_WORD[s].lower()}" for s in SECTIONS
                 if v["counts"].get(s, {}).get("open")]
        if not parts:
            return
        from bridge import telegram, tgtopics
        telegram.send(chat, f"↺ Retro ready · {b.get('title') or 'Butler'}\n" + " · ".join(parts),
                      telegram.panel_kb(chat, butler_id, b.get("project"), "Open the retro ↗"), markdown=False,
                      thread=tgtopics.thread_for(chat, butler_id))
    except Exception as e:  # noqa: BLE001 — a ping that fails is just a ping
        print(f"[retro] ping: {e!r}", file=sys.stderr)


def get(b: "dict | None", rid: str = "") -> "tuple[dict, int]":
    """GET butler/retro?session=…[&retro=…]"""
    from bridge import butler
    if not b:
        return {"error": "No such chat."}, 404
    remote = butler._remote(b)  # noqa: SLF001
    if remote:  # a Butler on another machine: that machine holds it
        got, code = butler._forward(b, "GET", f"butler/retro?session={b['id']}" + (f"&retro={rid}" if rid else ""))  # noqa: SLF001
        if code == 200 and isinstance(got.get("items"), list):
            got = {**got, "items": [mark_item(it, remote[0]) for it in got["items"]]}
        return got, code
    if not butler.is_butler(b):
        return {"error": "This chat isn't a Butler.", "retro": None, "items": []}, 200
    return view(b, rid), 200


def mark_item(it, node: str):
    """An item from a Butler on another machine, its images marked as that machine's
    (bridge/node_content.py), so the card here draws them from there."""
    if not node or not isinstance(it, dict) or not isinstance(it.get("images"), list):
        return it
    from bridge import node_content
    return {**it, "images": [node_content.mark(node, p) if isinstance(p, str) else p for p in it["images"]]}


def upload_owner(name: str) -> str:
    """The Butler a retro item's image folder (UPLOAD_DIR/retro-<item>) belongs to, or "":
    what the node port checks before it hands that image to a paired device."""
    if not name.startswith("retro-"):
        return ""
    it = _item(name[len("retro-"):])
    r = get_retro(it["retro"]) if it else None
    return r["butler"] if r else ""


def post(what: str, body: dict, b: dict) -> "tuple[dict, int]":
    """POST butler/retro/<start|item|submit|dismiss>, from butler.post."""
    try:
        if what == "start":
            return start(b, str(body.get("scope") or "since-last")), 200
        if what == "item":
            return save(b, body), 200
        if what == "submit":
            return submit(b), 200
        if what == "dismiss":
            return dismiss(b), 200
    except Refused as e:
        return {"error": str(e)}, 400
    return {"error": "No such route."}, 404
