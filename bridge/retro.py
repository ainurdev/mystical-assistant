"""A Butler's retrospective, shared by the dashboard and the Mini App.

Only real pending cards and things the user explicitly saved get a place up front.
A task changing state says nothing about what the human owes. retro_review reads the
journal independently, checks later replies and returns cited questions. Its worker
never occupies the Butler's session. A guarded transition out of building prevents a
late model answer from reopening a stopped, submitted or dismissed review.

Drafts save here. Submit sends a child's card directly to its job and records the
user's decisions, then sends one message to the Butler. No review turn in that chat
and no model between a permission and the job it belongs to.

Submit takes the retro out of the open states first, in one transaction with every check, and only
then answers cards: two submits at once are one. What came of it stays in `result` as `receipt`, for
a client that lost the answer (bridge/retro_replies.py). A card is answered only while it is the one
the item was made from (_card_now), whoever submits.
"""

import base64
import binascii
import hashlib
import json
import os
import re
import sys
import threading
import time
import uuid
from contextlib import closing

from bridge import cardbind, config, retro_hold, retro_pictures, store

SECTIONS = ("back", "wait", "dec", "q", "miss", "done")
SECTION_WORD = {"back": "Back from later", "wait": "Waiting on you", "dec": "Decisions", "q": "Open questions",
                "miss": "You may have missed", "done": "Done, you may not know"}
KINDS = ("choice", "multi", "text", "permission", "ack", "action")
STATES = ("open", "answered", "done", "later")
SCOPES = ("since-last", "24h", "open")
OPEN_STATES = ("building", "ready")
_lock = threading.Lock()
_workers: dict[str, threading.Event] = {}
_sending: set = set()       # retros claimed by a submit that is still going
MAX_PRESETS = 6
MAX_ITEMS = 60
REPLY_MAX = 8000
IMAGES_MAX = 6


class Refused(Exception):
    """Said back to the Butler (its tool) or the user (a route), never raised into a turn.
    `code` and `items` (the ones it is about) are for a client of bridge/retro_replies.py."""

    def __init__(self, why: str, code: str = "", items=()):
        super().__init__(why)
        self.code, self.items = code, list(items)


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
        due = [x for x in (_item_row(r) for r in rows) if _due(x, now)]
        if due:
            from bridge import butler_followups
            gone = {m for f in butler_followups.items(c, butler_id) if f["acted"] and f["state"] != "open" for m in f["members"]}
            due = [x for x in due if "retro:" + x["id"] not in gone]
    return due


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


def exact_of(r: dict, its: list) -> str:
    """One string for this retro as it stands: every item, what each card in it asks, every draft, and
    its pictures with what is in them (their names have it: retro_pictures). Not in it: `note`, which
    counts along while the review runs, and the times. The word in front keeps a machine that doesn't
    check pictures from taking one made here."""
    raw = json.dumps(["pictures", [r[k] for k in ("id", "butler", "seq", "scope", "state", "lede")],
                      [{k: v for k, v in i.items() if k != "updated"} for i in its]], sort_keys=True, default=str)
    return hashlib.sha256(raw.encode("utf-8", "surrogatepass")).hexdigest()


def _shown(it: dict) -> dict:
    """An item for a client, without the name of its card: butler/reply's, given on the board to who may."""
    return {**it, "ref": {k: v for k, v in it["ref"].items() if k != "reply"}}


def _shown_card(b: dict, it: dict) -> dict:
    """_shown, and for a task's card whether a submit could answer it now (`away`: on another machine)."""
    if not it["ref"].get("request_id"):
        return _shown(it)
    from bridge import node_run
    return {**_shown(it), "answerable": _card_now(b, it, True) is not None,
            "away": bool(node_run.current(store.get_session(it["ref"].get("session") or "")))}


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
    out["can_stop"] = r["state"] == "building"
    out["butler"] = r["butler"]
    shown = [_shown_card(b, i) for i in its]
    if r["state"] in OPEN_STATES:
        out["exact"] = exact_of(r, its)
        shown = [{**i, "pictures": retro_pictures.states(b["id"], i)} if i["images"] else i for i in shown]
        out["pictures"] = retro_pictures.offered(shown)
    elif got := retro_hold.delivery(r["id"]):
        out["delivery"] = got
    return {"retro": out, "items": shown, "counts": counts, "handled": sum(1 for i in its if handled(i)),
            "total": len(its), "sections": [{"id": s, "word": SECTION_WORD[s]} for s in SECTIONS]}


# ------- the facts -------------------------------------------------------------------------

def _since(b: dict, scope: str) -> "float | None":
    now = time.time()
    if scope == "24h":
        return now - 86400
    if scope == "open":
        return None
    with _c() as c:
        # Old task recaps and interrupted reads never covered the conversation.
        for r in c.execute("SELECT created, result FROM retros WHERE butler=? AND state='submitted' "
                           "ORDER BY seq DESC", (b["id"],)):
            if _j(r["result"], {}).get("reviewed"):
                return float(r["created"])
    return None


def _strip_rec(label: str) -> str:
    return re.sub(r"\s*\(recommended\)\s*$", "", label, flags=re.I)


def _card_item(t: dict, c: dict) -> dict:
    seq = t.get("seq")
    ref = {"task": t["id"], "seq": seq, "session": t.get("session"), "request_id": c.get("request_id"),
           "job": c.get("job_id"), **({"reply": c["reply"]} if c.get("reply") else {})}
    embed = {"from": f"#{seq} · {'question' if c.get('kind') == 'question' else 'permission'} card",
             "card": {k: c.get(k) for k in ("kind", "tool_name", "summary", "questions", "input", "detail", "cmd", "unclear") if c.get(k) is not None}}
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


def _cards(b: dict) -> list:
    """Only real waiting jobs. Reading plans for 130 tasks could make a node request time out."""
    from bridge import butler
    return [_card_item(t, card) for t in butler.tasks(b["id"])
            for card in butler._cards(t, butler._job_of(t))]  # noqa: SLF001


def _prior(c, bid: str, now: float) -> tuple:
    """Honor snoozes and drafts, recheck skipped questions, never import old automatic recaps."""
    from bridge import butler_followups
    back, pending, blocked = [], [], []
    owed = butler_followups.items(c, bid)
    settled = {m for f in owed if f["acted"] and f["state"] != "open" for m in f["members"]}
    rows = c.execute("SELECT i.*, r.state AS parent_state FROM retro_items i JOIN retros r ON r.id=i.retro "
                     "WHERE r.butler=? AND r.state IN ('submitted','dismissed') AND i.state!='carried' "
                     "ORDER BY r.seq DESC, i.ord", (bid,))
    for row in rows:
        i = _item_row(row)
        state = i["state"]
        if "retro:" + i["id"] in settled:
            continue        # you resolved it or put it off on the board; told below
        if state == "later" and _due(i, now) and not i["ref"].get("request_id"):
            if i["section"] == "dec":
                i["ref"]["decision"] = True
            i["ref"].setdefault("root", i["id"])      # one follow-up, however often it is carried
            back.append(dict(i, section="back"))
        elif state == "open" and not i["ref"].get("request_id"):
            if i["reply"] or i["images"] or i["section"] == "back":
                back.append(i)
            elif i["kind"] != "ack" and i["section"] in ("dec", "q"):
                pending.append(dict(i, context=i["body"] or i["why"]))
        elif state == "later" or (i["parent_state"] == "submitted" and state in ("done", "answered")):
            if i["kind"] != "ack" or i["reply"]:
                blocked.append(dict(i, context=f"{state} {i.get('decision') or _answer_of(i)}"))
    # A review must not ask again for what was settled or put off outside a Retro. An open one it may.
    for f in [f for f in owed if f["state"] != "open"][:MAX_ITEMS]:
        if (f["acted"] or f["kind"] in ("handoff", "saved")):
            blocked.append({"section": "q", "title": f["title"], "ref": {}, "fact": None, "updated": f["at"],
                            "context": f"{f['state']} {f['result'] or ''}".strip()})
    return back, pending, blocked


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
    """One review per Butler, even if the phone and dashboard both press Start."""
    if scope not in SCOPES:
        raise Refused(f"scope: one of {', '.join(SCOPES)}.")
    since, cards = _since(b, scope), _cards(b)
    rid, cancel = _id(), threading.Event()
    with _lock, _c() as c:
        c.execute("BEGIN IMMEDIATE")
        last = c.execute("SELECT * FROM retros WHERE butler=? ORDER BY seq DESC LIMIT 1", (b["id"],)).fetchone()
        if last and last["state"] in OPEN_STATES:
            c.rollback()
            return view(b, last["id"])
        now = time.time()
        seq = last["seq"] + 1 if last else 1
        back, pending, blocked = _prior(c, b["id"], now)
        found = sorted((cards + back)[:MAX_ITEMS], key=_sort_key)
        c.execute("INSERT INTO retros (id, butler, seq, since, scope, state, note, created, updated) "
                  "VALUES (?,?,?,?,?,'building',?,?,?)",
                  (rid, b["id"], seq, since, scope, "Gathering conversations…", now, now))
        for k, it in enumerate(found):
            _insert(c, rid, k, it, "fact")
            if it.get("id"):
                c.execute("UPDATE retro_items SET state='carried', updated=? WHERE id=?", (now, it["id"]))
            blocked.append(dict(it, context="Already on this card", updated=now))
        c.commit()
        _workers[rid] = cancel
    try:
        threading.Thread(target=_build, args=(b, rid, pending, blocked, cancel),
                         daemon=True, name=f"retro-{rid}").start()
    except RuntimeError:
        _finish(b, rid, [], "Couldn't start the reviewer. Please retry.")
        with _lock:
            _workers.pop(rid, None)
    _publish(b["id"])
    return view(b, rid)


def _build(b, rid, pending, blocked, cancel):
    from bridge import retro_review

    def progress(note):
        if cancel.is_set():
            raise retro_review.Failed("Review stopped.")
        with _c() as c:
            c.execute("UPDATE retros SET note=?, updated=? WHERE id=? AND state='building'", (note, time.time(), rid))

    try:
        r = get_retro(rid)
        if not r or r["state"] != "building" or cancel.is_set():
            return
        limit = MAX_ITEMS - len(items(rid))
        news = retro_review.review(b, r, pending, blocked, cancel, progress, limit) if limit else []
        if not cancel.is_set():
            _finish(b, rid, news, "" if limit else "This card is full. Review again after handling these items.",
                    pending if limit else [])
    except retro_review.Failed as e:
        _finish(b, rid, [], str(e))
    except Exception as e:  # noqa: BLE001 — no private prompt in the log
        print(f"[retro] review {rid}: {type(e).__name__}", file=sys.stderr)
        _finish(b, rid, [], "The review was interrupted. Please retry.")
    finally:
        with _lock:
            _workers.pop(rid, None)


def _finish(b: dict, rid: str, news: list, note: str, pending=()) -> bool:
    """Claim the result before inserting anything. Never alter an item someone is editing."""
    with _c() as c:
        c.execute("BEGIN IMMEDIATE")
        if not c.execute("UPDATE retros SET state='ready', note=?, updated=? "
                         "WHERE id=? AND butler=? AND state='building'", (note, time.time(), rid, b["id"])).rowcount:
            return False
        for i in pending:
            c.execute("UPDATE retro_items SET state='carried' WHERE id=? AND state='open'", (i["id"],))
        base = c.execute("SELECT count(*) FROM retro_items WHERE retro=?", (rid,)).fetchone()[0]
        for k, item in enumerate(sorted(news, key=_sort_key)):
            _insert(c, rid, base + k, item, "review")
        c.commit()
    _publish(b["id"])
    if not note:
        _ping(b["id"], rid)
    return True


def _cancel(rid):
    with _lock:
        event = _workers.get(rid)
        if event:
            event.set()


def stop(b: dict, rid: str) -> dict:
    if not _finish(b, rid, [], "Review stopped. Your saved items are still here."):
        raise Refused("This review is no longer running.")
    _cancel(rid)
    return view(b, rid)


def recover() -> None:
    """A bridge restart killed the reader. Keep its saved cards, never spend again at boot."""
    with _lock, _c() as c:
        for row in c.execute("SELECT id FROM retros WHERE state='building'").fetchall():
            if row["id"] not in _workers:
                c.execute("UPDATE retros SET state='ready', note=?, updated=? WHERE id=? AND state='building'",
                          ("The bridge restarted during review. Please retry.", time.time(), row["id"]))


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
    p = os.path.join(d, retro_pictures.name(n + 1, raw, _EXT[mime]))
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
        return _shown(_item(it["id"]) or it)
    kw["updated"] = time.time()
    with _c() as c:
        # Asked again in the write: a submit may have taken the retro since, without this answer.
        if not c.execute(f"UPDATE retro_items SET {', '.join(f'{k}=?' for k in kw)} WHERE id=? AND (state='later' OR "
                         "EXISTS (SELECT 1 FROM retros WHERE id=? AND state IN ('building','ready')))",
                         (*kw.values(), it["id"], r["id"])).rowcount:
            raise Refused(f"Retro #{r['seq']} was just closed, so this wasn't saved.")
        c.execute("UPDATE retros SET updated=? WHERE id=?", (kw["updated"], r["id"]))
    _publish(b["id"])
    return _shown(_item(it["id"]) or it)


def _answer_of(it: dict) -> str:
    labels = [_strip_rec(it["presets"][k]["label"]) for k in it["picks"] if k < len(it["presets"])]
    said = "none of these" if it["none"] else ", ".join(labels)
    reply = it["reply"].strip()
    if reply:
        said = f"{said} — {reply}" if said else reply
    return said


def _still_says(it: dict, t: dict, job) -> bool:
    """Whether a card with no name of its own (cardbind: a secret, or an older machine's) still asks
    what the item shows."""
    from bridge import butler

    def said(card):
        return json.loads(json.dumps(cardbind.asks(card), default=str))
    now = next((c for c in butler._cards(t, job) if c.get("request_id") == it["ref"]["request_id"]), None)  # noqa: SLF001
    return now is not None and said(_card_item(t, now)["embed"]["card"]) == said((it.get("embed") or {}).get("card") or {})


def _card_now(b: dict, it: dict, named: bool = False):
    """The job whose waiting card is the very one this item was made from, or None: the Butler's own
    task, in the session it had, that session's running turn, the request, its kind and all it asks.
    `named`: only a card cardbind can name, so the job checks it once more as it takes it."""
    from bridge import butler
    ref = it["ref"]
    t = butler.task(str(ref.get("task") or ""))
    if (not t or t["butler"] != b["id"] or t.get("cleared") or t["state"] == "cancelled"
            or not t.get("session") or t["session"] != ref.get("session")):
        return None
    job = butler._job_of(t)  # noqa: SLF001
    if job is None or job.id != ref.get("job") or job.interrupted:
        return None
    entry = next((p for p in list(job.pending or []) if p.get("request_id") == ref.get("request_id")), None)
    kind = ((it.get("embed") or {}).get("card") or {}).get("kind")
    if entry is None or entry.get("kind") != kind:
        return None
    if ref.get("reply"):
        return job if cardbind.fits(job, entry, ref["reply"]) else None
    return job if not named and _still_says(it, t, job) else None


def _card_answer(it: dict) -> dict:
    """The item's answer as Job.respond takes it."""
    if it["kind"] == "permission":
        allow = 0 in it["picks"]
        return {"behavior": "allow" if allow else "deny",
                "message": None if allow else (it["reply"].strip() or None)}
    card = (it.get("embed") or {}).get("card") or {}
    qs = [q for q in (card.get("questions") or []) if isinstance(q, dict)]
    if len(qs) == 1 and it["presets"] and not it["none"]:
        answers = [{"header": qs[0].get("header") or qs[0].get("question") or "",
                    "labels": [it["presets"][k]["label"] for k in it["picks"] if k < len(it["presets"])],
                    "notes": it["reply"].strip() or None}]
    else:
        answers = [{"header": q.get("header") or q.get("question") or "", "labels": [],
                    "notes": it["reply"].strip() or "(no answer)"} for q in qs or [{}]]
    return {"behavior": "allow", "answers": answers}


_UNSURE = "its card may not have been answered: look at the task"


def _to_card(b: dict, it: dict, may, named: bool, last: bool) -> "tuple[str, bool | None]":
    """A child's card answered from the retro: straight to its job, as butler.respond does.
    (what became of it, whether it was answered: None when nobody can say)."""
    from bridge import butler_replies
    ref = it["ref"]
    try:
        job = _card_now(b, it, named)
        if job is None:
            return "its card was answered or gone before you sent this", False
        with butler_replies.taking(job.id, ref["request_id"]) as mine:
            if not mine:
                return "its card was answered before you sent this", False
            if not _reach(it, may, last):
                return "not sent: this device may not answer it any more", False
            how = _card_answer(it)
            took = job.respond(ref["request_id"], **how, **({"expect": ref["reply"]} if ref.get("reply") else {}))
            if took is False:
                return "its card was answered before you sent this", False
            if not took:        # neither: the machine it runs on didn't answer, and may have it
                return _UNSURE, None
    except Exception as e:  # noqa: BLE001 — the retro is claimed: the rest still goes, and this one is said
        print(f"[retro] card {it['id']}: {e!r}", file=sys.stderr)
        return _UNSURE, None
    return ("answered" if it["kind"] != "permission" else "allowed" if how["behavior"] == "allow" else "denied"), True


def _reach(it: dict, may, last: bool) -> bool:
    """Whether who submits may answer this item's task from here."""
    from bridge import node_run
    sid = it["ref"].get("session")
    return may(sid) and not (last and node_run.current(store.get_session(sid)))


def _undecided(it: dict) -> bool:
    """Marked answered with no answer in it. The clients don't save one so, but a submit must not
    make a Deny, or "(no answer)", of it."""
    if it["state"] != "answered":
        return False
    if it["kind"] == "permission":
        return it["none"] or it["picks"] not in ([0], [1])
    if it["none"] and it["picks"]:
        return True
    return not it["picks"] and not it["reply"].strip()


def _decision(i: dict) -> bool:
    """A choice still goes to the ledger if it came back under Later."""
    return i["state"] == "answered" and (i["section"] == "dec" or bool(i["ref"].get("decision")))


def _text(r: dict, its: list, card_said: dict) -> str:
    n, h = len(its), sum(1 for i in its if handled(i))
    lines = [f"↺ Retro #{r['seq']} · my answers · {h} of {n} handled (retro {r['id']}; butler_retro_result has it as JSON)"]

    def lab(i: dict) -> str:
        return f"#{i['ref']['seq']} {i['title']}" if i["ref"].get("seq") else i["title"]

    def answered(i: dict) -> bool:
        return i["state"] == "answered" and bool(i["picks"] or i["none"] or i["kind"] in ("text", "action"))

    def group(title: str, rows: list) -> None:
        if rows:
            lines.append("")
            lines.append(title)
            lines.extend(rows)
    group("DECISIONS (recorded)", [f"- {lab(i)} → {i.get('decision') or _answer_of(i)}" for i in its if _decision(i)])
    group("ANSWERS", [f"- {lab(i)} → {_answer_of(i)}" + (f" [{card_said[i['id']]}]" if i["id"] in card_said else "")
                      for i in its if answered(i) and not _decision(i)])
    group("DONE", [f"- {lab(i)}" for i in its if i["state"] == "done" and i["kind"] == "action"])
    seen = [i for i in its if i["state"] == "done" and i["kind"] != "action"]
    if seen:
        lines += ["", "SEEN (no action): " + "; ".join(lab(i) for i in seen)]
    group("LATER", [f"- {lab(i)} → back {_later_word(i.get('later_until'))}" for i in its if i["state"] == "later"])
    group("REPLIES", [f"- {lab(i)}:\n  " + i["reply"].strip().replace("\n", "\n  ")
                      + (f"\n  [{len(i['images'])} image(s) attached]" if i["images"] else "")
                      for i in its if i["reply"].strip() and not answered(i)])
    left = [i for i in its if not handled(i)]
    if left:
        lines += ["", f"LEFT OPEN ({len(left)}, review again next time): " + "; ".join(lab(i) for i in left)]
    return "\n".join(lines)


def _later_word(u) -> str:
    if u == "next":
        return "at the next retro"
    try:
        return time.strftime("%a %d %b %H:%M", time.localtime(float(u)))
    except (TypeError, ValueError):
        return "later"


def _claimable(b: dict, rid: str, exact: "str | None", may) -> dict:
    """The open retro a submit or dismiss is for, inside its transaction."""
    from bridge import butler
    r = open_retro(b["id"])
    if not r:
        raise Refused("No open retro.", "changed")
    if rid and r["id"] != rid:
        raise Refused("That retro was replaced by a newer one. Read it again.", "changed")
    if exact is not None:
        if not butler.is_butler(store.get_session(b["id"])):
            raise Refused("This chat isn't a Butler.", "changed")
        if exact_of(r, items(r["id"])) != exact:
            raise Refused("This retro changed since you read it, so nothing was sent. Read it again.", "changed")
    if not may(None):
        raise Refused("not found", "not_found")
    return r


_SAID = ("retro", "sent", "cards", "missed", "unsure", "told", "outcome", "pictures")


def _receipt(b: dict, rid: str, exact: str) -> "dict | None":
    """What this same submit did already, or None while its retro is open."""
    r = get_retro(rid)
    if not r or r["butler"] != b["id"]:
        raise Refused("That retro isn't this Butler's. Read it again.", "changed")
    if r["state"] == "dismissed":
        raise Refused(f"Retro #{r['seq']} was dismissed.", "dismissed")
    if r["state"] != "submitted":
        return None
    got = _j(r["result"], {}).get("receipt") or {}
    if got.get("exact") != exact:
        raise Refused(f"Retro #{r['seq']} was already submitted, with other answers than these.", "submitted")
    if "told" not in got:
        if rid in _sending:
            raise Refused("It is being sent now.", "sending")
        raise Refused("Mystical stopped while it sent this, and doesn't send it again by itself. "
                      "Look at the tasks and the Butler's chat.", "unfinished")
    return {"ok": True, "again": True, **{k: got[k] for k in _SAID if k in got}}


def _keep(rid: str, payload: dict, receipt: dict) -> None:
    with _c() as c:
        c.execute("UPDATE retros SET result=?, updated=? WHERE id=?",
                  (json.dumps({**payload, "receipt": receipt}), time.time(), rid))


def submit(b: dict, rid: str = "", exact: "str | None" = None, may=None, last: bool = False) -> dict:
    """Cards to their tasks, decisions to the ledger, one message to the Butler.

    POST butler/retro/submit names nothing, or the retro (`rid`). butler/retro/send names all of it
    (`exact`), and then nothing goes out unless every answer in it can (bridge/retro_replies.py).
    `may(child)`: whether who submits may, for the Butler (None) and each card's task."""
    may, named = may or (lambda child: True), exact is not None
    if not named:
        return _submit(b, rid, None, may, last, None)
    via = getattr(may, "via", None)     # the paired device, by the node port's route
    # Copied before the claim, and outside its transaction: whether these are the pictures of the
    # exact retro is asked in there, as their paths are in `exact`.
    r = get_retro(rid)
    its = items(rid) if r and r["butler"] == b["id"] and r["state"] in OPEN_STATES else []
    try:
        pics = retro_pictures.seal(b["id"], rid, its)
    except OSError as e:
        print(f"[retro] pictures {rid}: {e!r}", file=sys.stderr)
        raise Refused("The pictures couldn't be copied for the Butler, so nothing was sent.", "pictures") from None
    try:
        return retro_hold.said(_submit(b, rid, exact, may, last, pics, via))
    finally:
        if rid and _j((get_retro(rid) or {}).get("result"), {}).get("receipt", {}).get("run") != pics.run:
            pics.drop()         # refused, or another tap's went


_OFF = {retro_pictures.GONE: "is gone or can't be read", retro_pictures.CHANGED: "isn't the one that was added",
        retro_pictures.UNKNOWN: "was added by an older Mystical, which kept no record of it",
        retro_pictures.BIG: "is over this machine's size limit"}


def _pictures_off(its: list, pics) -> None:
    """Refuses a send whose pictures can't all go, as they were added."""
    if retro_pictures.over(its):
        raise Refused(f"This machine sends at most {config.UPLOAD_MAX_COUNT} pictures at once, and these answers have "
                      "more. Nothing was sent.", "picture_limit", [i["id"] for i in its if i["images"]])
    if pics.off:
        raise Refused(f"A picture {_OFF[next(iter(pics.off.values()))]}. Nothing was sent: remove it, or add it "
                      "again.", "pictures", pics.off)


def _submit(b: dict, rid: str, exact: "str | None", may, last: bool, pics, via: "str | None" = None) -> dict:
    named, hold = exact is not None, None
    with _c() as c:
        c.execute("BEGIN IMMEDIATE")        # no draft, review or other submit moves until this is claimed
        if named and (did := _receipt(b, rid, exact)):
            if not may(None):
                raise Refused("not found", "not_found")
            return did
        r = _claimable(b, rid, exact, may)
        its = items(r["id"])
        if not any(handled(i) or i["reply"].strip() for i in its):
            raise Refused("Nothing to send yet: answer, mark or set aside at least one item.", "nothing")
        cards = [i for i in its if i["ref"].get("request_id") and i["state"] == "answered"]
        if named:
            if pics.of != {i["id"]: i["images"] for i in its}:      # changed and changed back around the copying
                raise Refused("This retro changed since you read it, so nothing was sent. Read it again.", "changed")
            if off := [i["id"] for i in its if _undecided(i)]:
                raise Refused("An item is marked answered with no clear answer in it.", "undecided", off)
            if off := [i["id"] for i in cards if _card_now(b, i, True) is None or not _reach(i, may, last)]:
                raise Refused("A card you answered isn't open any more, or can't be answered from here. "
                              "Nothing was sent.", "cards", off)
            _pictures_off(its, pics)
            if via:
                try:
                    hold = retro_hold.take(b["id"], via, last)
                except retro_hold.Held as e:
                    raise Refused(f"Nothing was sent: {e.why}.", "place") from None
        rid = r["id"]
        receipt = {"exact": exact_of(r, its), "retro": rid, **({"run": pics.run} if named else {})}
        _sending.add(rid)
        try:
            c.execute("UPDATE retros SET state='submitted', result=?, updated=?, note=CASE state WHEN 'building' "
                      "THEN 'Review stopped. Your saved items are still here.' ELSE note END WHERE id=?",
                      (json.dumps({"receipt": receipt}), time.time(), rid))
            if hold:
                retro_hold.keep(c, pics.run, hold)
            c.commit()
        except BaseException:
            _sending.discard(rid)
            raise
    try:
        _cancel(rid)
        return _send(b, r, its, cards, receipt, may, named, last, pics, bool(hold))
    finally:
        _sending.discard(rid)


def _send(b: dict, r: dict, its: list, cards: list, receipt: dict, may, named: bool, last: bool, pics, held: bool = False) -> dict:
    """A claimed retro, out: only submit calls this, once."""
    went = {i["id"]: _to_card(b, i, may, named, last) for i in cards}
    card_said = {k: said for k, (said, _) in went.items()}
    now = time.time()
    payload = {"retro": r["id"], "seq": r["seq"], "items": [],
               "reviewed": r["state"] == "ready" and not r["note"]}
    for i in its:
        o = {"item": i["id"], "section": i["section"], "kind": i["kind"], "title": i["title"], "ref": _shown(i)["ref"],
             "state": i["state"]}
        if i["picks"]:
            o["picks"] = [_strip_rec(i["presets"][k]["label"]) for k in i["picks"] if k < len(i["presets"])]
        if i["none"]:
            o["none"] = True
        if i["reply"].strip():
            o["reply"] = i["reply"].strip()
        if i["images"]:
            o["images"] = pics.items[i["id"]] if pics else i["images"]
        if i.get("later_until"):
            o["later"] = i["later_until"]
        if i["id"] in card_said:
            o["card"] = card_said[i["id"]]
        if _decision(i):
            o["decision"] = i.get("decision") or _answer_of(i)
        payload["items"].append(o)
    text = _text(r, its, card_said)
    images = pics.paths if pics else [p for i in its for p in i["images"] if os.path.isfile(p)][:config.UPLOAD_MAX_COUNT]
    had = {i["id"]: n for i in its if (n := sum(p in images for p in (pics.items.get(i["id"], []) if pics else i["images"])))}
    receipt = {**receipt, "sent": text, "cards": card_said, "missed": [k for k, (_, ok) in went.items() if not ok],
               "unsure": [k for k, (_, ok) in went.items() if ok is None],      # of the missed: may have been answered
               "pictures": {"saved": sum(len(i["images"]) for i in its), "sent": len(images), "items": had},
               "files": pics.files if pics else [[p, retro_pictures.kept(p)] for p in images]}
    with _c() as c:
        c.execute("BEGIN IMMEDIATE")
        for o in payload["items"]:
            if o.get("decision"):
                c.execute("INSERT INTO retro_decisions (id, butler, retro, item, text, ref, at) VALUES (?,?,?,?,?,?,?)",
                          (_id(), b["id"], r["id"], o["item"], o["decision"], json.dumps(o["ref"]), now))
        c.execute("UPDATE retros SET result=?, updated=? WHERE id=?",
                  (json.dumps({**payload, "receipt": receipt}), now, r["id"]))
        c.commit()
    try:
        from bridge import queue_manager
        queue_manager.enqueue(b["id"], text=text, prompt=text, images=images, model=None, effort=None,
                              permission_mode=None, width=None, sel=[], surface="retro", chat_id=b["chat_id"],
                              project=b.get("cwd") or b.get("project") or "",
                              **({"run_job_id": pics.run, "sent_why": retro_hold.SENT_WHY} if held
                                 else {"run_job_id": pics.run} if pics and images else {}))
        receipt.update(told=True, outcome="incomplete" if receipt["missed"] or len(images) < receipt["pictures"]["saved"] else "sent")
    except Exception as e:  # noqa: BLE001 — the answers are kept; say it
        print(f"[retro] submit {r['id']}: {e!r}", file=sys.stderr)
        # It may have got in before it failed. Never said to be sent, and never tried again.
        receipt.update(told=False, outcome="uncertain", pictures={**receipt["pictures"], "sent": None})
    _keep(r["id"], payload, receipt)
    _publish(b["id"])
    if not receipt["told"] and not named:
        raise Refused("Saved, but the message to the Butler didn't go out. Tell it to read butler_retro_result.")
    return {"ok": True, **{k: receipt[k] for k in _SAID}}


_MESSAGE = re.compile(r"↺ Retro #\d+ · my answers · \d+ of \d+ handled \(retro ([0-9a-f]{12}); ")


def _resend_to(sid: str, item, r: "dict | None", receipt: dict, may) -> None:
    """Refuses unless this queued message is still this Retro's, for the Butler that was to get it."""
    from bridge import butler
    s = store.get_session(sid)
    if not may(None):
        raise Refused("This device may not send to this Butler.", "access")
    if not r or r["state"] != "submitted" or not receipt.get("sent"):
        raise Refused(_unsent("there is no record of which pictures went with it"))
    if item.text != receipt["sent"] or item.prompt != receipt["sent"]:
        raise Refused(_unsent("its text isn't the one that was submitted"))
    if not s or r["butler"] != sid or not butler.is_butler(s):
        raise Refused(_unsent("this chat isn't the Butler it was submitted to"))
    if butler._remote(s):  # noqa: SLF001
        raise Refused(_unsent("the Butler runs on another machine now"))
    if item.project != (s.get("cwd") or s.get("project") or ""):
        raise Refused(_unsent("the Butler works in another folder now"))


def _unsent(why: str) -> str:
    return (f"Not sent again: {why}. Your answers are saved. To go on, write to the Butler: ask it to read "
            "butler_retro_result, and add the pictures to that message.")


def resend(sid: str, item, may=None) -> "retro_pictures.Sealed | None":
    """RETRY on a Retro's message in the queue (queue_manager.QueueItem): new copies of the very pictures
    that went with it, or None when it had none. Refused when they can't all go: its text says they are
    there. Only the message goes again; the cards and decisions were done when it was submitted.

    What went is read from the Retro's own record, never from the item. A held one (bridge/retro_hold.py)
    retried from a device is held again, to the first place and that device, pictures or not."""
    hold, via = retro_hold.of(item), getattr(may, "via", None)
    held = hold if via else None
    may = may or (lambda child: True)
    m = _MESSAGE.match(item.text or "")
    r = get_retro(m[1]) if m else None
    got = _j(r["result"], {}) if r else {}
    receipt = got.get("receipt") or {}
    had = sum(len(o.get("images") or []) for o in got.get("items") or [])
    if hold and item.status == "failed" and hold.state() == "unsure":
        raise Refused(str(retro_hold.Held(unsure=True)), "unsure")
    if not held and not had and not item.images and ("items" in got or "image(s) attached]" not in (item.text or "")):
        return None
    _resend_to(sid, item, r, receipt, may)
    if r["id"] in _sending:
        raise Refused("It is still being sent.", "sending")
    if item.status == "done":
        from bridge import queue_manager
        far = retro_hold.delivery(r["id"]) if hold else None
        sure = far["state"] == "delivered" if far else item.result != queue_manager.FOLDED
        raise Refused(_unsent("the Butler already had it, pictures and all") if sure else
                      str(retro_hold.Held(unsure=True)))
    files = receipt.get("files")
    if not files and (had or not held):
        raise Refused(_unsent("an older Mystical sent it, and kept no record of its pictures"))
    if len(files) != had:
        raise Refused(_unsent("not all of its pictures were there the first time"))
    if len(files) > config.UPLOAD_MAX_COUNT:
        raise Refused(_unsent(f"this machine sends at most {config.UPLOAD_MAX_COUNT} pictures at once now"))
    try:
        pics = retro_pictures.again(sid, r["id"], files)
    except OSError as e:
        print(f"[retro] pictures again {r['id']}: {e!r}", file=sys.stderr)
        raise Refused(_unsent("its pictures couldn't be copied")) from None
    try:
        if pics.off:
            raise Refused(_unsent(f"a picture {_OFF[next(iter(pics.off.values()))]}"))
        _resend_to(sid, item, r, receipt, may)      # asked again: copying took a moment
        if held:
            pics.hold = held.again(via)
    except retro_hold.Held as e:
        pics.drop()
        raise Refused(_unsent(e.why)) from None
    except BaseException:
        pics.drop()
        raise
    return pics


def resent(run: str, hold: "dict | None" = None) -> None:
    """The queue takes the copies resend made: their folder is this Retro's too (upload_owner)."""
    with _c() as c:
        c.execute("BEGIN IMMEDIATE")
        got = _j(c.execute("SELECT result FROM retros WHERE id=?", (run[:12],)).fetchone()["result"], {})
        got["receipt"].setdefault("runs", []).append(run)
        c.execute("UPDATE retros SET result=? WHERE id=?", (json.dumps(got), run[:12]))
        if hold:
            retro_hold.keep(c, run, hold)
        c.commit()


def dismiss(b: dict, rid: str = "", exact: "str | None" = None, may=None) -> dict:
    """Close it unsent; what you left comes back next time. POST butler/retro/dismiss names nothing, or
    the retro; butler/retro/drop all of it."""
    may = may or (lambda child: True)
    with _c() as c:
        c.execute("BEGIN IMMEDIATE")
        if exact is not None:
            r = get_retro(rid)
            if r and r["butler"] == b["id"] and r["state"] == "submitted":
                raise Refused(f"Retro #{r['seq']} was already submitted.", "submitted")
            if r and r["butler"] == b["id"] and r["state"] == "dismissed" and may(None):
                return {"ok": True, "again": True, "retro": rid}
        r = _claimable(b, rid, exact, may)
        c.execute("UPDATE retros SET state='dismissed', updated=? WHERE id=?", (time.time(), r["id"]))
        c.commit()
    _cancel(r["id"])
    _publish(b["id"])
    return {"ok": True, "retro": r["id"]}


def result(b: dict, a: dict) -> str:
    """butler_retro_result: what the user sent, as JSON."""
    rid = str(a.get("retro") or "")
    with _c() as c:
        row = c.execute("SELECT * FROM retros WHERE butler=? AND " + ("id=?" if rid else "state='submitted'")
                        + " ORDER BY seq DESC LIMIT 1", (b["id"], rid) if rid else (b["id"],)).fetchone()
    got = _j(row["result"], {}) if row else {}
    if "items" not in got:          # none, or claimed this moment
        raise Refused("No submitted retro" + (f" {rid}." if rid else " yet."))
    return json.dumps({k: v for k, v in got.items() if k != "receipt"})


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
            # A card on a third machine: this one's submit goes one hop (bridge/retro_replies.py).
            got = {**got, "items": [mark_item({**it, "answerable": False} if isinstance(it, dict) and it.get("away") else it,
                                              remote[0]) for it in got["items"]]}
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
    what the node port checks before it hands that image to a paired device. Or the one the copies of
    a sent retro went to (retro_pictures.Sealed)."""
    if not name.startswith("retro-"):
        r = get_retro(name[:12]) if re.fullmatch(r"[0-9a-f]{32}", name) else None
        got = (_j(r["result"], {}).get("receipt") or {}) if r else {}
        return r["butler"] if r and name in (got.get("run"), *got.get("runs", ())) else ""
    it = _item(name[len("retro-"):])
    r = get_retro(it["retro"]) if it else None
    return r["butler"] if r else ""


def post(what: str, body: dict, b: dict, may=None) -> "tuple[dict, int]":
    """POST butler/retro/<start|stop|item|submit|dismiss>, from butler.post. `may`: submit's."""
    try:
        if what == "start":
            return start(b, str(body.get("scope") or "since-last")), 200
        if what == "stop":
            return stop(b, str(body.get("retro") or "")), 200
        if what == "item":
            return save(b, body), 200
        if what == "submit":
            return submit(b, str(body.get("retro") or ""), may=may), 200
        if what == "dismiss":
            return dismiss(b, str(body.get("retro") or ""), may=may), 200
    except Refused as e:
        return {"error": str(e)}, 400
    return {"error": "No such route."}, 404
