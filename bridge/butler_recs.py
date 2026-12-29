"""A Butler's recommendations: optional work in its own project, offered and never started by itself.

A Butler that found follow-up work offered it as spin-offs, each a session of its own beside the board
the Butler runs, with nothing on why or where it came from (2026-12-23). Work in the Butler's own
project belongs on its board. So butler_recommend leaves a card under the reply, and:

  - A recommendation is a row of butler_recs, not of butler_tasks. It takes no slot and no place on
    the board, and no work list has it.
  - Only a person starts one (post, Telegram's button). Start files the task through butler.add, as
    any other task, and marks the row in that same transaction: a double click, a replayed request
    and two surfaces at once all find it taken, and file nothing.
  - Dismiss keeps the row, so it can be put back and the Butler is told not to offer it again.
  - A spin_off call in a Butler has its own project's rows sent here (split), whatever the model was
    told, and a row you place on that project on a Spin-off card, an old card included, becomes a task
    here too (from_card). So no path starts a separate session for the Butler's own project.

"Own project" is the main checkout, not a name: a worktree, a subfolder, a remote's owner/repo and a
folder name all resolve to it (own, is_own). A name two projects share stays unplaced: you pick.

When you say yes in words instead, butler_start takes the recommendation's id and your message
(assigned), so its card can't start it a second time.

Each can carry your note, for the agent that gets it (2026-12-24):

  - Saving one starts nothing and tells nobody. It is a field of the row, so it outlives a reload, a
    dismissal and Put back. It is yours: the card shows it apart from the Butler's reason and evidence.
  - It joins the task's brief in _claim, inside the transaction that files the task. So every start
    (Start, Start all, Telegram, your yes in words) takes the note as it stands at that moment, once,
    and the pages only have to save before they start.
  - A save names the revision it was written over. One written over an older note is refused (Stale),
    and the page asks which to keep. After the start it can't change: that would look like a message.
  - The Butler hears that there is a note, never its words: it would copy them into the brief too.

A Butler on another machine keeps its rows there: get and post are forwarded as its board is. Stdlib only.
"""

import json
import os
import sys
import time
import uuid
from contextlib import closing

from bridge import butler, config, provenance, store
from bridge.butler import Refused

MAX_ITEMS, MAX_OPEN = 10, 30
MAX_NOTE = 5000      # more than one Telegram message holds; the pages' NOTE_MAX is the same


class _Taken(Exception):
    """Another tap got there first."""


class Stale(Refused):
    """The note was changed since this one was started from."""


# ------- which project is the Butler's own ------------------------------------------------

def own(b: dict) -> str:
    """The main checkout of the Butler's project, or "" when it has none here."""
    from bridge import chat_images
    base = os.path.realpath(os.path.join(config.BASE_PATH, str(b.get("project") or "/").lstrip("/")))
    return chat_images.root_of(b.get("cwd")) or chat_images.root_of(base) or ""


def is_own(root: str, hint: str, rel: str, roots: list) -> bool:
    """Whether where the agent said a row goes is the Butler's own project. `rel` is where spinoffs
    placed it, "" when it couldn't."""
    from bridge import chat_images, github, spinoffs
    if not root:
        return False
    if rel:
        return os.path.realpath(os.path.join(config.BASE_PATH, rel.lstrip("/"))) == root
    if not hint:      # nobody said: in a Butler that is its own project
        return True
    for p in (hint, os.path.join(config.BASE_PATH, hint.lstrip("/"))):
        if os.path.isabs(p) and os.path.isdir(p) and chat_images.root_of(p) == root:
            return True
    slug = spinoffs._slug(hint)  # noqa: SLF001
    if slug and f"{slug[0]}/{slug[1]}".lower() in {x.lower() for x in github.remote_slugs(root)}:
        return True
    name = os.path.basename(root).lower()
    return hint.strip("/").lower() == name and not any(os.path.basename(r).lower() == name for _, r in roots)


# ------- the rows -----------------------------------------------------------------------

def _row(r) -> dict:
    d = dict(r)
    for k, empty in (("origin", None), ("sources", [])):
        try:
            d[k] = json.loads(d[k]) if d.get(k) else empty
        except ValueError:
            d[k] = empty
    return d


def rows(bid: str) -> list:
    with closing(store._connect()) as c:  # noqa: SLF001
        return [_row(r) for r in c.execute("SELECT * FROM butler_recs WHERE butler=? ORDER BY n", (bid,))]


def of(bid: str, rid: str) -> "dict | None":
    return next((r for r in rows(bid) if r["id"] == rid), None)


def _same(title: str) -> str:
    return " ".join(title.casefold().split())


def _put(c, b: dict, turn: str, key: str, r: dict) -> str:
    """One new row, under the caller's write lock. The key makes a replay find the row it made."""
    had = c.execute("SELECT id FROM butler_recs WHERE butler=? AND key=?", (b["id"], key)).fetchone()
    if had:
        return had["id"]
    now, rid = time.time(), "r" + uuid.uuid4().hex[:7]
    n = c.execute("SELECT COALESCE(MAX(n),0)+1 FROM butler_recs WHERE butler=?", (b["id"],)).fetchone()[0]
    c.execute("INSERT INTO butler_recs(id,butler,turn,n,key,title,brief,why,project,node,flow,after,origin,sources,"
              "state,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'open',?,?)",
              (rid, b["id"], turn, n, key, r["title"], r["brief"], r["why"], b.get("project") or "/", r.get("node"),
               r.get("flow"), r.get("after"), json.dumps(r["origin"]) if r["origin"] else None,
               json.dumps(r["sources"]), now, now))
    return rid


def _read(b: dict, turn: str, raw, i: int, strict: bool) -> dict:
    from bridge import node_helpers, team
    if not isinstance(raw, dict):
        raise Refused(f"Item {i} isn't an object.")
    out = {"title": provenance.tidy(raw.get("title"), 140), "why": provenance.tidy(raw.get("why")),
           "brief": team.redact(str(raw.get("brief") or "").strip()[:20000])[0],
           "flow": raw.get("flow") if raw.get("flow") in butler.FLOWS else None,
           "sources": provenance.links(raw.get("sources")), "node": None, "after": raw.get("after") or None}
    if not out["title"]:
        raise Refused(f"Item {i} needs a title.")
    try:
        out["origin"] = provenance.make(b, turn, raw)
    except Refused as e:
        raise Refused(f"Item {i}: {e}") from None
    if strict:
        if not out["why"] or not out["brief"]:
            raise Refused(f"Item {i} needs why it matters and a brief.")
        if not (out["origin"]["task"] or out["origin"]["finding"] or out["sources"]):
            raise Refused(f"Item {i} needs where it came from: from_task, from_source or sources.")
        if raw.get("node"):
            m = node_helpers.find(str(raw["node"]))
            if not m:
                raise Refused(f"No paired machine called “{raw['node']}”.")
            out["node"] = m["id"]
    return out


def propose(b: dict, job, items, strict: bool = True) -> "tuple[list, list]":
    """(the rows on this turn's card, what the Butler should know). Files and starts nothing."""
    from bridge import spinoffs
    if job is None:
        raise Refused("No turn is running to recommend this in.")
    if not isinstance(items, list) or not items:
        raise Refused("Give at least one item.")
    if len(items) > MAX_ITEMS and strict:
        raise Refused(f"Recommend at most {MAX_ITEMS} at once: pick the ones worth their time.")
    read = [_read(b, job.id, raw, i, strict) for i, raw in enumerate(items, 1)]
    root = own(b)
    if strict:
        roots = spinoffs._roots()  # noqa: SLF001
        for i, raw in enumerate(items, 1):
            hint = " ".join(str(raw.get("project") or "").split())
            if hint and not is_own(root, hint, spinoffs._place(hint, roots, {})[0], roots):  # noqa: SLF001
                raise Refused(f"Item {i} is for another project: offer it with spin_off.")
    board = {_same(t["title"]): t for t in butler.tasks(b["id"]) if t["state"] in butler.OPEN}
    refs: list = []
    made, notes = [], []
    for i, r in enumerate(read, 1):      # what it comes after, before anything is written
        a = r["after"]
        if a is None:
            continue
        if isinstance(a, int) or str(a).isdigit():
            if not 1 <= int(a) < i:
                raise Refused(f"Item {i}: after must name an earlier item, 1 to {i - 1}, or a task like \"#3\".")
            r["after"] = int(a)
        else:
            r["after"] = butler.find(b["id"], str(a), history=True)["id"]
    with closing(store._connect()) as c:  # noqa: SLF001
        c.execute("BEGIN IMMEDIATE")
        have = [_row(x) for x in c.execute("SELECT * FROM butler_recs WHERE butler=? ORDER BY n", (b["id"],))]
        for i, r in enumerate(read, 1):
            if isinstance(r["after"], int):
                r["after"] = refs[r["after"] - 1]
                if not r["after"]:
                    raise Refused(f"Item {i} comes after one that can't be offered. Offer it without after, or leave it out.")
            name = _same(r["title"])
            old = next((x for x in reversed(have) if _same(x["title"]) == name), None)
            if old and old["state"] == "open" and old["turn"] == job.id:     # said again in this turn: corrected
                c.execute("UPDATE butler_recs SET brief=?,why=?,flow=?,node=?,after=?,origin=?,sources=?,updated=? WHERE id=?",
                          (r["brief"], r["why"], r["flow"], r["node"], r["after"], json.dumps(r["origin"]),
                           json.dumps(r["sources"]), time.time(), old["id"]))
                refs.append(old["id"])
                made.append(old["id"])
            elif old and old["state"] == "open":
                notes.append(f"“{r['title']}” is open already as {old['id']}, on an earlier card.")
                refs.append(old["id"])
            elif old and old["state"] == "dismissed":
                notes.append(f"The user dismissed “{r['title']}”: it isn't offered again.")
                refs.append("")
            elif name in board:
                notes.append(f"“{r['title']}” is task #{board[name]['seq']} on the board already.")
                refs.append(board[name]["id"])
            else:
                rid = _put(c, b, job.id, f"{job.id}:{name}", r)
                refs.append(rid)
                made.append(rid)
                have.append({**r, "id": rid, "state": "open", "turn": job.id})
        if sum(x["state"] == "open" for x in have) > MAX_OPEN:
            raise Refused(f"{MAX_OPEN} recommendations are open already. Wait until the user has gone through them.")
        c.commit()
    if made and not any(e.get("type") == "recommendations" for e in list(job.events)):
        job.add({"type": "recommendations", "card": job.id})
    butler._publish(b["id"])  # noqa: SLF001
    return [r for r in rows(b["id"]) if r["id"] in made], notes


def said(made: list, notes: list) -> str:
    out = []
    if made:
        n = len(made)
        out.append(f"The card is under your reply: {n} recommendation{'s' if n > 1 else ''} ("
                   + ", ".join(f"{r['id']} “{r['title']}”" for r in made) + "). Nothing was started or filed: only the user's "
                   "Start makes one a task on this board. Lead your reply with one line and don't list them again.")
        bare = [r["title"] for r in made if not r["why"]]
        if bare:
            out.append("The card says no reason was given for: " + "; ".join(bare) + ". Call butler_recommend again with the "
                       "same titles, why and where each came from.")
    return " ".join(out + notes) or "Nothing to recommend."


def tool(b: dict, job, a: dict) -> str:
    return said(*propose(b, job, a.get("items")))


def split(b: dict, made: list, roots: list) -> "tuple[list, list]":
    """A spin_off call's rows in a Butler: (its own project's, the rest). A row that is on a work list
    already stays on the Spin-off card, which only links to it."""
    root = own(b)
    mine = [r for r in made if not r["repeat"] and is_own(root, r["hint"], r["project"], roots)]
    ours = {r["n"] for r in mine}
    for r in made:
        if r["after"] and (r["n"] in ours) != (r["after"] in ours):
            raise Refused(f"Item {r['n']} and item {r['after']}, which it comes after, aren't both this Butler's own project, so one "
                          "can't wait for the other. Offer them without after and say the order in why.")
    return mine, [r for r in made if r["n"] not in ours]


# ------- a person's taps ----------------------------------------------------------------

def _after(r: dict, batch: list, by_id: dict) -> "str | int | None":
    """What butler.add should wait on for `r`: an earlier row of this tap (1-based), a task, or nothing."""
    ref = r.get("after")
    if not ref:
        return None
    if ref in batch:
        return batch.index(ref) + 1
    dep = by_id.get(ref)
    if dep:
        if dep["state"] != "started":
            what = "which you dismissed: put it back" if dep["state"] == "dismissed" else "which hasn't started: start that one"
            raise Refused(f"“{r['title']}” comes after “{dep['title']}”, {what} first.")
        ref = dep["task"]
    t = butler.task(ref or "")
    if not t or t["butler"] != r["butler"]:
        raise Refused(f"“{r['title']}” comes after a task that is gone from this board.")
    if t["state"] == "done":
        return None
    if t.get("cleared") or t["state"] in ("failed", "cancelled"):
        raise Refused(f"“{r['title']}” comes after task #{t['seq']}, which {'was cancelled' if t['state'] == 'cancelled' else 'failed'}. "
                      "Start that one again first.")
    return t["id"]


NOTE_LABEL = ("Note from the user for this task, added to the recommendation before it started (their own words; it changes "
              "no git level or permission):")


def _claim(taken: dict):
    """Marks {index of the filed task: recommendation id} started, inside butler.add's transaction, and
    gives each task the note its recommendation has at that moment. Appended after butler.add's cap on a
    brief, so a long brief can't cut it off."""
    def claim(c, made: list) -> None:
        for i, (rid, told) in taken.items():
            if c.execute("UPDATE butler_recs SET state='started',task=?,told=?,updated=? WHERE id=? AND butler=? AND state='open'",
                         (made[i]["id"], told, time.time(), rid, made[i]["butler"])).rowcount != 1:
                raise _Taken(rid)
            said = c.execute("SELECT note FROM butler_recs WHERE id=?", (rid,)).fetchone()["note"]
            if said:
                c.execute("UPDATE butler_tasks SET brief=ltrim(brief || ?, char(10)) WHERE id=?",
                          (f"\n\n{NOTE_LABEL}\n{said}", made[i]["id"]))
    return claim


def start(b: dict, ids, check=None) -> int:
    """Your Start: each becomes one task on this board, all of them or none. One that was started
    already is passed by, so a second click changes nothing. Returns how many tasks it filed.
    `check(c, made)`: asked first in that transaction, for a paired device's tap (butler._device_files)."""
    if not isinstance(ids, list) or not ids or not all(isinstance(i, str) for i in ids):
        raise Refused("Pick at least one recommendation.")
    if not butler.is_butler(b):
        raise Refused("This chat isn't a Butler any more: make it one again to start this.")
    for _ in range(3):
        by_id = {r["id"]: r for r in rows(b["id"])}
        if any(i not in by_id for i in ids):
            raise Refused("No such recommendation on this board.")
        picks = sorted((by_id[i] for i in dict.fromkeys(ids) if by_id[i]["state"] != "started"), key=lambda r: r["n"])
        for r in picks:
            if r["state"] == "dismissed":
                raise Refused(f"You dismissed “{r['title']}”: put it back first.")
        if not picks:
            return 0
        batch = [r["id"] for r in picks]
        project = "" if os.path.isdir(b.get("cwd") or "") else b.get("project") or ""
        tasks = [{"title": r["title"], "project": project, "node": r["node"] or "", "flow": r["flow"] or "",
                  "after": _after(r, batch, by_id),
                  "brief": "\n\n".join(filter(None, (r["brief"], provenance.words(r["why"], r["origin"], r["sources"], b["id"]),
                                                     "The user started this from the Butler's recommendation.")))}
                 for r in picks]
        take = _claim({i: (rid, 0) for i, rid in enumerate(batch)})

        def claim(c, made: list, take=take) -> None:
            if check:
                check(c, made)
            take(c, made)
        try:
            butler.add(b, tasks, by="you", claim=claim)
        except _Taken:       # another tap filed one of them just now: look again, start what is left
            continue
        butler._publish(b["id"])  # noqa: SLF001
        return len(picks)
    raise Refused("These are being started elsewhere: look again.")


def dismiss(b: dict, rid: str, on: bool = True) -> None:
    """Out of your way, or back. One that was started is a task: that is cancelled on the board."""
    was, now = ("open", "dismissed") if on else ("dismissed", "open")
    with closing(store._connect()) as c:  # noqa: SLF001
        r = c.execute("SELECT state FROM butler_recs WHERE id=? AND butler=?", (rid, b["id"])).fetchone()
        if not r:
            raise Refused("No such recommendation on this board.")
        if r["state"] != now and c.execute("UPDATE butler_recs SET state=?,told=0,updated=? WHERE id=? AND state=?",
                                           (now, time.time(), rid, was)).rowcount != 1:
            raise Refused("It was started: it is a task on the board now.")
    butler._publish(b["id"])  # noqa: SLF001


def note(b: dict, rid: str, text, rev) -> None:
    """Your note on one, "" to clear it. `rev` is the note_rev it was written over. Starts nothing."""
    if not isinstance(text, str) or not isinstance(rev, int) or isinstance(rev, bool):
        raise Refused("Send the note's text and the revision it changes.")
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\0", "").strip()
    if len(text) > MAX_NOTE:
        raise Refused(f"A note holds up to {MAX_NOTE:,} characters: this one has {len(text):,}.")
    with closing(store._connect()) as c:  # noqa: SLF001
        c.execute("BEGIN IMMEDIATE")
        r = c.execute("SELECT state,note,note_rev FROM butler_recs WHERE id=? AND butler=?", (rid, b["id"])).fetchone()
        if not r:
            raise Refused("No such recommendation on this board.")
        if r["note"] == text:      # a save sent twice
            return
        if r["state"] == "started":
            raise Refused("It started before this note was saved, so its agent didn't get it. Tell the task instead.")
        if r["note_rev"] != rev:
            raise Stale("This note was changed somewhere else since you opened it.")
        c.execute("UPDATE butler_recs SET note=?,note_rev=note_rev+1,updated=? WHERE id=?", (text, time.time(), rid))
        c.commit()
    butler._publish(b["id"])  # noqa: SLF001


def from_card(b: dict, cid: str, picks: list) -> dict:
    """Rows of a Spin-off card you placed on the Butler's own project: tasks here, never sessions of
    their own. `picks` is [(row, flow, after)], `after` an earlier one's recommendation id. Returns {row number: recommendation id}. The card and row
    number are the key, so a tap sent twice files nothing the second time."""
    turn, out = f"spin:{cid}", {}
    with closing(store._connect()) as c:  # noqa: SLF001
        c.execute("BEGIN IMMEDIATE")
        for row, flow, after in picks:
            after = out.get(row.get("after")) or after
            out[row["n"]] = rid = _put(c, b, turn, f"{turn}:{row['n']}", {
                "title": row["title"], "brief": row.get("brief") or "", "why": row.get("why") or "", "flow": flow, "after": after,
                "origin": row.get("origin"), "sources": row.get("sources") or []})
            c.execute("UPDATE butler_recs SET flow=?,after=? WHERE id=? AND state='open'", (flow, after, rid))
        c.commit()
    start(b, list(out.values()))
    return out


def assigned(b: dict, tasks):
    """butler_start's side: a task that is an open recommendation needs your words for it, and takes the
    card's row with it. Returns butler.add's claim, or None."""
    from bridge import butler_memory
    mine = {r["id"]: r for r in rows(b["id"]) if r["state"] == "open" and not r["turn"].startswith("spin:")}
    named = {_same(r["title"]): r for r in mine.values()}
    taken: dict = {}
    for i, t in enumerate(tasks if isinstance(tasks, list) else []):
        if not isinstance(t, dict):
            continue
        rid = str(t.get("recommendation") or "")
        if not rid:
            r = named.get(_same(str(t.get("title") or "")))
            if r:
                raise Refused(f"“{r['title']}” is your open recommendation {r['id']}: the user's Start on its card starts it. If they "
                              "told you in words to do it, pass recommendation and the source of that message.")
            continue
        if rid not in mine:
            raise Refused(f"{rid} isn't an open recommendation of yours.")
        with closing(store._connect()) as c:  # noqa: SLF001
            word = next(butler_memory.sources(c, b["id"], key=str(t["source"])), None) if t.get("source") else None
        if not word or word.get("order_unknown") or word["at"] < mine[rid]["created"]:
            raise Refused("Give the source of the human message that says to do it, sent after you recommended it (butler_recall).")
        taken[i] = (rid, 1)
    if not taken:
        return None
    claim = _claim(taken)

    def go(c, made: list) -> None:
        try:
            claim(c, made)
        except _Taken as e:
            raise Refused(f"{e} was started or dismissed just now. Check butler_status.") from None
    return go


# ------- what is read of them -------------------------------------------------------------

def view(b: dict) -> dict:
    """Every card, by the turn that offered it."""
    tasks = {t["id"]: t for t in butler.tasks(b["id"], history=True)}
    all_rows = rows(b["id"])
    by_id = {r["id"]: r for r in all_rows}
    names = {}
    cards: dict = {}
    for r in all_rows:
        if r["turn"].startswith("spin:"):
            continue
        t = tasks.get(r["task"])
        dep = by_id.get(r["after"]) or tasks.get(r["after"])
        if r["node"] and r["node"] not in names:
            names[r["node"]] = butler._node_name(r["node"])  # noqa: SLF001
        cards.setdefault(r["turn"], []).append({
            "id": r["id"], "title": r["title"], "brief": r["brief"], "why": r["why"], "flow": r["flow"] or "",
            "project": r["project"] or "", "node_name": names.get(r["node"], ""), "state": r["state"],
            "note": r["note"], "note_rev": r["note_rev"],
            "after": (f"task #{dep['seq']}" if "seq" in dep else dep["title"]) if dep else "",
            "sources": r["sources"], "origin": provenance.view(r["origin"], b["id"], r["created"]),
            "task": {"seq": t["seq"], "title": t["title"], "state": t["state"], "session": t["session"] or "",
                     "note": t["note"] or ""} if t else None})
    return {"cards": [{"id": k, "rows": v} for k, v in cards.items()], "can_start": butler.is_butler(b)}


def get(b: "dict | None") -> "tuple[dict, int]":
    if not b:
        return {"error": "No such chat."}, 404
    if butler._remote(b):  # noqa: SLF001
        return butler._forward(b, "GET", f"butler/recs?session={b['id']}")  # noqa: SLF001
    return view(b), 200


def post(what: str, body: dict, b: dict, check=None) -> "tuple[dict, int]":
    """POST butler/recs/start {ids}, butler/recs/dismiss {id, on} and butler/recs/note {id, text, rev}.
    Refused is answered by butler.post."""
    if what == "start":
        start(b, body.get("ids"), check)
    elif what == "dismiss":
        dismiss(b, str(body.get("id") or ""), body.get("on") is not False)
    elif what == "note":
        try:
            note(b, str(body.get("id") or ""), body.get("text"), body.get("rev"))
        except Stale as e:
            return {"error": str(e)}, 409
    else:
        return {"error": "No such route."}, 404
    return view(b), 200


def status_line(bid: str) -> str:
    """The open ones, for butler_status."""
    left = [f"{r['id']} “{r['title']}”" + (" (with the user's note, which its task gets by itself)" if r["note"] else "")
            for r in rows(bid) if r["state"] == "open" and not r["turn"].startswith("spin:")]
    return "\n\nRecommended, waiting for the user's Start: " + "; ".join(left) if left else ""


def pop_line(b: "dict | None") -> str:
    """What you did with its recommendations since the Butler's last turn, said to it once."""
    try:
        if not b or not butler.is_butler(b):
            return ""
        with closing(store._connect()) as c:  # noqa: SLF001
            c.execute("BEGIN IMMEDIATE")
            new = [_row(r) for r in c.execute("SELECT * FROM butler_recs WHERE butler=? AND told=0 ORDER BY n", (b["id"],))]
            c.execute("UPDATE butler_recs SET told=1 WHERE butler=? AND told=0", (b["id"],))
            c.commit()
        if not new:
            return ""
        told = "; ".join(f"“{r['title']}” " + {"started": f"started, as task #{(butler.task(r['task'] or '') or {}).get('seq', '?')}",
                                               "dismissed": "dismissed"}.get(r["state"], "put back") for r in new)
        return f"[mystical] Since your last turn the user went through your recommendations: {told}. Don't start or offer these again."
    except Exception as e:  # noqa: BLE001 — never holds a turn up
        print(f"[butler_recs] line: {e!r}", file=sys.stderr)
        return ""


# ------- Telegram ------------------------------------------------------------------------

def phone(b: "dict | None", rid: str = "", card: str = "", said: str = "") -> "tuple[str, dict | None]":
    """(text, buttons) of a card as its own Telegram message: enough to decide on without opening it.
    Named by the card, or by a row of it. Read as the pages read it, so a Butler on another machine too."""
    got, code = get(b)
    rows_ = next((c["rows"] for c in got.get("cards") or [] if c["id"] == card or any(r["id"] == rid for r in c["rows"])), None)
    if code != 200 or not rows_:
        return "", None
    out, keys, pens = ["🛎 Recommended tasks"], [], []
    left = [r for r in rows_ if r["state"] == "open"]
    for i, r in enumerate(rows_, 1):
        o, t = r["origin"], r["task"]
        how = f" — started as task #{t['seq']}" if t else " — dismissed" if r["state"] == "dismissed" else ""
        out.append(f"\n{i}. {r['title']}{how}")
        if r["state"] != "open":
            continue
        where = f"task #{o['task']['seq']} “{o['task']['title']}”" if o["task"] else "this Butler's chat" if o["known"] else "not recorded"
        out.append(f"Why: {provenance.tidy(r['why'], 280) or 'no reason was given'}\nFrom: {where}"
                   + (f" · “{provenance.tidy(o['finding']['quote'], 160)}”" if o["finding"] else "")
                   + "".join(f"\n{x['url']}" for x in r["sources"][:2] if x.get("url"))
                   + (f"\nAfter: {r['after']}" if r["after"] else "")
                   + (f"\n✎ Your note, for its agent: {provenance.tidy(r['note'], 280)}" if r.get("note") else ""))
        if len(keys) < 8:
            keys.append([{"text": f"▶ Start {i} as Butler task", "callback_data": f"br:s:{b['id']}:{r['id']}"},
                         {"text": f"✕ Dismiss {i}", "callback_data": f"br:d:{b['id']}:{r['id']}"}])
            if "note" in r:      # not from a machine whose Mystical is older than notes
                pens.append({"text": f"✎ {'Edit' if r['note'] else 'Add'} note {i}", "callback_data": f"br:n:{b['id']}:{r['id']}"})
    keys += [pens[i:i + 3] for i in range(0, len(pens), 3)]
    if len(left) > 1:
        keys.append([{"text": f"▶ Start all {len(left)} as Butler tasks", "callback_data": f"br:a:{b['id']}:{left[0]['id']}"}])
    text = "\n".join(out)
    return (text if len(text) < 3600 else text[:3600] + "…\nOpen the chat for the rest.") + (f"\n\n{said}" if said else ""), \
        {"inline_keyboard": keys} if keys else None


def tapped(b: dict, what: str, rid: str) -> str:
    """A Telegram button, through the same route the pages use. Returns why it didn't go, or ""."""
    if what == "d":
        got, code = butler.post("butler/recs/dismiss", {"id": rid}, b)
    else:
        ids = [rid]
        if what == "a":
            seen, code = get(b)
            if code != 200:
                return seen.get("error") or "It didn't start."
            card = next((c for c in seen["cards"] if any(r["id"] == rid for r in c["rows"])), {"rows": []})
            ids = [r["id"] for r in card["rows"] if r["state"] == "open"]
            if not ids:
                return "Nothing on the card is left to start."
        got, code = butler.post("butler/recs/start", {"ids": ids}, b)
    return "" if code == 200 else got.get("error") or "It didn't go."


def ask_note(b: dict, rid: str, said: str = "") -> "tuple[str, dict | None]":
    """The message you reply to with a note. The revision it shows rides in its Back button, which the
    reply brings along (note_ref), so a reply after a restart is still a note and never a prompt."""
    got, _code = get(b)
    r = next((r for c in got.get("cards") or [] for r in c["rows"] if r["id"] == rid), None)
    if not r or "note" not in r or r["state"] != "open":
        return "", None
    from bridge import team
    now = team.redact(r["note"])[0]
    text = (f"✎ Note for “{r['title']}”\n\nReply to this message with your note. It goes to this task's agent when you start it. "
            "Saving it starts nothing.")
    if now:
        text += f"\n\nA reply replaces the note it has now:\n{now[:3000]}{'…' if len(now) > 3000 else ''}"
    keys = [{"text": "↩ Back to the tasks", "callback_data": f"br:b:{b['id']}:{rid}:{r['note_rev']}"}]
    if now:
        keys.append({"text": "✕ Clear note", "callback_data": f"br:c:{b['id']}:{rid}:{r['note_rev']}"})
    return text + (f"\n\n{said}" if said else ""), {"inline_keyboard": [keys]}


def note_ref(msg: dict) -> "tuple[str, str, int] | None":
    """(the Butler, the recommendation, the revision) when `msg` is one of ask_note's, else None."""
    for row in (msg.get("reply_markup") or {}).get("inline_keyboard") or []:
        for k in row:
            p = str(k.get("callback_data") or "").split(":")
            if p[:2] == ["br", "b"] and len(p) == 5 and p[4].isdecimal():
                return p[2], p[3], int(p[4])
    return None


def wrote(b: dict, rid: str, text: str, rev: int) -> str:
    """A note from Telegram, through the same route the pages use. Returns why it wasn't kept, or ""."""
    got, code = butler.post("butler/recs/note", {"id": rid, "text": text, "rev": rev}, b)
    return "" if code == 200 else got.get("error") or "The note wasn't saved."
