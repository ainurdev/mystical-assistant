"""The designs a Butler's tasks published, for the Preview design button on the board's rows.

show_design journals a `design` event in the chat that called it (gateway_tools._show_design),
which is what draws PREVIEW DESIGN there. The board reads those same events, so a design from
before this existed shows too, and nothing has to be recorded twice.

Every open board reads this every 4 s, so it is one indexed query for the whole board
(ix_butler_output: session, type), never one per task or a walk of a transcript. Files are
touched only for a task that has a design: its board.json, for the title and pages it has now
and to leave out a board since deleted.

  - A helper's design counts for the task whose chat it works in; that chat is the one named.
  - A task run again keeps the designs of its earlier attempts (butler_attempts).
  - The `browser` tool journals the same event for the chat's own browser. That isn't a design
    anyone published, so its board (browser-<chat>) is left out.

Another machine. A board is on the disk of the machine its turn ran on (the turn's `runtime`),
which needn't be where its chat runs now. One on a paired machine goes out with `away`, that
machine's name. It also carries `node` and `there` (the chat's id on it) when the dashboard can
open it, through the node proxy its design view already uses for a chat on that machine (web
lib/machine): this machine lists that chat as running there, and has `admin` there, the level the
node port asks for on chat/design. Nothing here grants or widens that; the node checks each call.
Named only, with no button:
  - on the phone: the Mini App has no node proxy.
  - below admin, a machine since unpaired, or a chat that has moved off the machine that has it.
  - a board whose every page is an address (`live`): localhost there isn't localhost here, so it
    needs that machine's own browser. A mixed board opens, and the view says so on such a page.
  - a third machine, behind the Butler's: one hop, as everything about nodes.
A Butler's machine from before this sends no `designs`: no button.

Reading this marks nothing read. Stdlib only, best-effort: never raises into the board.
"""

import json
import os
import sys
from contextlib import closing

from bridge import store

_roots: "dict[str, str]" = {}      # a chat's folder -> its project's main checkout (git answers once)

_QUERY = """WITH own AS (
 SELECT id,session FROM butler_tasks WHERE butler=? AND cleared=0 AND session IS NOT NULL
 UNION SELECT t.id,a.session FROM butler_tasks t JOIN butler_attempts a ON a.task=t.id
 WHERE t.butler=? AND t.cleared=0
), chats AS (
 SELECT id,session,session AS source FROM own
 UNION ALL SELECT own.id,own.session,h.id FROM own CROSS JOIN sessions h ON h.parent_session=own.session
) SELECT c.id,c.session,e.payload,e.ts,
 (SELECT runtime FROM turns WHERE turns.id=e.turn_id) AS runtime
 FROM chats c CROSS JOIN events e ON e.session_id=c.source
 WHERE e.type='design' ORDER BY e.ts DESC, e.rowid DESC"""


def _root(s: dict) -> "str | None":
    from bridge import design_board
    key = f"{s.get('cwd')}\0{s.get('project')}"
    hit = _roots.get(key)
    if hit and os.path.isdir(hit):
        return hit
    root = design_board.root_for(s)
    if root:
        _roots[key] = root
    return root


def _far(sid: str, node: str) -> dict:
    """How a design that chat `sid` made on `node` goes out: see "Another machine" above."""
    from bridge import butler, node_trust
    s = store.get_session(sid)
    at = butler._remote(s) if s else None
    there = at[1] if at and at[0] == node else ""
    ok = there and (node_trust.remote(node) or {}).get("level") == "admin"
    return {"away": butler._node_name(node), **({"node": node, "there": there} if ok else {})}


def _place(sid: str, node: str) -> "tuple[str | None, dict]":
    """(the project its boards are in here, what to say of them) for a design made on `node`
    ("" = this machine); (None, {}) when its chat or its project is gone."""
    from bridge import butler, node_trust
    if node:
        return None, _far(sid, node)
    s = store.get_session(sid)
    root = _root(s) if s else None
    # Made here by a chat that has since moved: the design view would ask the other machine.
    return root, {"away": node_trust.read()["name"]} if root and butler._remote(s) else {}


def _named_only(far: dict) -> dict:
    return {"away": far["away"]} if far.get("away") else {}


def of_board(butler_id: str) -> "dict[str, list]":
    """{task id: its designs, newest first}, only for tasks that have one. Each is {board,
    session, title, pages, at} and what "Another machine" says: ids the view opens with, never a path."""
    from bridge import design_board
    try:
        with closing(store._connect()) as c:
            rows = c.execute(_QUERY, (butler_id, butler_id)).fetchall()
        out: "dict[str, list]" = {}
        seen, places = set(), {}
        for r in rows:
            try:
                ev = json.loads(r["payload"])
            except (TypeError, ValueError):
                continue
            board = ev.get("board") if isinstance(ev, dict) else None
            sid = r["session"]
            if not isinstance(board, str) or board == f"browser-{sid[:8]}" or (r["id"], board) in seen:
                continue
            seen.add((r["id"], board))
            ran = str(r["runtime"] or "")
            node = ran[len("node:"):] if ran.startswith("node:") else ""
            if (sid, node) not in places:
                places[(sid, node)] = _place(sid, node)
            root, far = places[(sid, node)]
            title, pages, live = str(ev.get("title") or ""), len(ev.get("pages") or []), ev.get("live") is True
            if root:
                try:
                    now = design_board.load(root, board)
                except design_board.Refused:
                    continue                       # deleted since
                title, pages = str(now.get("title") or title), len(now.get("pages") or [])
                live = all_live(now)
            elif not far:
                continue                           # its chat or its project is gone
            out.setdefault(r["id"], []).append(
                {"board": board, "session": sid, "title": title or "Design", "pages": pages, "at": r["ts"],
                 **({"live": True} if live else {}), **(_named_only(far) if live else far)})
        return out
    except Exception as e:  # noqa: BLE001 — a board without its designs is still a board
        print(f"[butler] designs {butler_id}: {e!r}", file=sys.stderr)
        return {}


def all_live(meta: dict) -> bool:
    """Is every page of this board an address, rather than a file?"""
    pages = meta.get("pages") or []
    return bool(pages) and all(p.get("url") for p in pages)


def mark_away(board: dict, node: str) -> dict:
    """A board another machine sent: what its tasks designed is on that machine, under the ids it
    has there, which are the ids its chats are listed under here (node_mirror). A machine and a
    chat's id it names itself are never taken from it."""
    for t in board.get("tasks") or []:
        if not isinstance(t, dict) or not isinstance(t.get("designs"), list):
            continue
        out = []
        for d in t["designs"]:
            if not isinstance(d, dict):
                continue
            sid = str(d.get("session") or "")
            far = {"away": str(d["away"])} if d.get("away") else _far(sid, node)
            if d.get("live") or far.get("there") != sid:
                far = _named_only(far)
            out.append({**{k: v for k, v in d.items() if k not in ("away", "node", "there")}, **far})
        t["designs"] = out
    return board
