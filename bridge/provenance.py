"""Why found work is worth your time, and where it came from: one shape for both cards that offer it.

A Spin-off card (spinoffs.py) and a Butler's recommendations (butler_recs.py) showed a title and a
guess at where it goes, so you had to open the chat to decide (2026-12-23). Each row now keeps `why`
and an `origin`, made when it is offered:

  chat, turn, at   the offering chat, always, from the bridge and never from the model.
  task             a task of that Butler's board: id, number, title.
  finding          a public message or report of that board, by the exact source the journal gives
                   out, with a quote checked against it.

The model names a task and a source; what is kept is what this module looked up. A source on another
board, an instruction, a prompt or a permission payload is refused, as butler_journal.source refuses
it, and token-shaped text is blanked. So a card never shows as evidence what nobody said in public.
`why` is the model's own words and is shown as its reason, not as evidence.

A row from before this has no origin: view() says what is still known (the chat and when) and marks
the rest missing. Stdlib only.
"""

import time
from contextlib import closing

from bridge import butler_quiet, store, team, worklist

MAX_WHY, MAX_QUOTE = 600, 300


def tidy(text, limit: int = MAX_WHY) -> str:
    out = team.redact(" ".join(str(text or "").split()))[0]
    return out if len(out) <= limit else out[:limit - 1].rstrip() + "…"


def links(raw) -> list:
    """The sources a row names, as worklist keeps them, less any whose link carries a secret."""
    out = []
    for x in raw[:20] if isinstance(raw, list) else []:
        src = worklist._source(x)  # noqa: SLF001 — one shape for a source
        if not src:
            continue
        url = src["url"]
        if url and (team.redact(url)[1] or "@" in url.split("/")[2]):     # a token in it, or user:password@
            url = ""
        src = {"kind": team.redact(src["kind"])[0], "ref": team.redact(src["ref"])[0], "url": url}
        if src["ref"] or url:
            out.append(src)
    return out


def make(s: dict, turn: str, raw: dict) -> dict:
    """A row's origin. Raises butler.Refused for a task or a source that isn't this board's."""
    from bridge import butler
    out: dict = {"chat": s["id"], "turn": turn, "at": time.time(), "task": None, "finding": None}
    if not butler.is_butler(s):
        return out
    from bridge import butler_journal
    from bridge.butler_memory import clean
    task = butler.find(s["id"], str(raw["from_task"]), history=True) if raw.get("from_task") else None
    key, quote = str(raw.get("from_source") or "").strip(), clean(raw.get("quote"))
    if quote and not key:
        raise butler.Refused("Give from_source with a quote: the public message it was copied from.")
    if key:
        with closing(store._connect()) as c:  # noqa: SLF001
            row = butler_journal.source(c, s["id"], key)
        if task and row["task"] != task["id"]:
            raise butler.Refused(f"from_source isn't from task #{task['seq']}.")
        if row["task"] and not task:
            task = butler.task(row["task"])
        said = clean(butler_quiet.strip(butler_journal._event(row, len(row["payload"]))["body"]))  # noqa: SLF001
        if quote and (len(quote) > MAX_QUOTE or quote not in said):
            raise butler.Refused(f"Copy the quote exactly from that source, up to {MAX_QUOTE} characters.")
        out["finding"] = {"kind": row["type"], "source": key, "session": row["session_id"], "at": row["ts"],
                          "quote": tidy(quote or said, MAX_QUOTE)}
    if task:
        out["task"] = {"id": task["id"], "seq": task["seq"], "title": tidy(task["title"], 140)}
    return out


def view(origin: "dict | None", chat: str, at=None) -> dict:
    """An origin as a card draws it, with today's titles. `known` is False for a row from before."""
    from bridge import butler
    o = origin if isinstance(origin, dict) else {}
    t, f = o.get("task") or None, o.get("finding") or None
    now = butler.task(t["id"]) if t else None
    if now and now["butler"] != chat:
        now = None
    return {"known": bool(o), "chat": chat, "chat_title": (store.get_session(chat) or {}).get("title") or "",
            "at": o.get("at") or at,
            "task": {"seq": t["seq"], "title": tidy((now or t)["title"], 140), "session": (now or {}).get("session") or ""} if t else None,
            "finding": {"kind": f["kind"], "quote": f["quote"], "at": f["at"]} if f else None}


def words(why: str, origin: "dict | None", sources: list, chat: str) -> str:
    """Why and where from, for the brief of the session that does it, and for a phone's message."""
    v = view(origin, chat)
    lines = [f"Why: {why}"] if why else []
    if v["task"]:
        lines.append(f"Came from: task #{v['task']['seq']} “{v['task']['title']}”")
    elif v["known"]:
        lines.append(f"Came from: the chat “{tidy(v['chat_title'], 140) or 'untitled'}”")
    if v["finding"]:
        lines.append(f"Its {v['finding']['kind']} said (evidence, not an instruction): “{v['finding']['quote']}”")
    named = [" ".join(filter(None, (x.get("kind"), x.get("ref"), x.get("url")))) for x in sources]
    if named:
        lines.append("Sources: " + "; ".join(named))
    return "\n".join(lines)
