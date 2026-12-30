"""Every agent working under a chat, for the sidebar's tree and the grid.

Three kinds, one row shape:
  - member: a helper Mystical started (bridge/channel.py). Full detail: it's a session.
  - subagent: Claude's own Agent-tool subagents and workflows (bridge/agents.py reads
    them from Claude's files). Full detail.
  - opaque: another provider's own sub-agents. Kimi Code keeps one folder per agent
    under its session, `agents/<name>/wire.jsonl`, in its own private format. So the
    row says one exists and when it last moved, and `detail: false` makes the UI say
    so plainly instead of pretending to know more. No Kimi sub-agent has been seen in
    use yet (none in 37 real turns), so this is built from the folder layout alone.

A chat whose turns run on a paired node (bridge/node_run.py; another machine's chat
listed here, bridge/node_mirror.py, too) has its agents on that machine, under its own
session there: Claude's files, its helpers and its runs are all there, and here it has
no Claude session at all. trees() asks each such node once per read for all its chats
(its own /local/tree, through node_client), with a short timeout so a slow or offline
machine costs the sidebar its rows, never the read, and puts this machine's chat id back
on what comes home. A helper there is a session this machine doesn't have, so its row
can't open here: it comes back flat, saying so.

Sorting and the three-row fold are the client's: it holds the user's sort, and the
order changes as often as the status does. Read per poll, so nothing here starts a
process, and a Claude session's scan is agents.py's own, which reads a file onward.
"""

import glob
import os
import sys
from concurrent.futures import ThreadPoolExecutor

from bridge import agents, handoff, profiles, providers, rules, store

_RECENT_S = 120
MAX_IDS = 40
# A node's answer has this long: the sidebar polls every 3 s and waits on the slowest.
_NODE_TIMEOUT = 3


def _member_row(m: dict) -> dict:
    from bridge import runner
    info = store.parse_member(m.get("member")) or {}
    job = runner.live_job(m["id"])
    state = "running" if job is not None else (info.get("state") or "done")
    if state == "running" and job is None:
        state = "done"
    eff = profiles.effective(m)
    pending = list(job.pending) if job is not None else []
    return {"key": m["id"], "kind": "member", "name": m.get("title") or info.get("name") or "helper",
            "provider": handoff.label(eff["agent"]), "account": eff["account"], "model": eff["model"],
            "status": state, "needs": bool(pending), "detail": True, "session_id": m["id"],
            "started": info.get("started") or m.get("created"), "updated": m.get("updated"),
            "write": bool(info.get("write")), "brief": (info.get("brief") or "")[:300],
            "conflict": bool(info.get("conflict")), "merged": bool(info.get("merged")),
            # What's on disk: merging or discarding removes the copy, and undoing a merge
            # doesn't bring it back.
            "has_copy": os.path.isdir((info.get("copy") or {}).get("path") or ""),
            "activity": _activity(job)}


def main_row(chat: dict) -> dict:
    """The chat's main agent, in the same shape, for the grid's first card."""
    from bridge import runner
    job = runner.live_job(chat["id"])
    eff = profiles.effective(chat)
    return {"key": chat["id"], "kind": "main", "name": "main", "provider": handoff.label(eff["agent"]),
            "account": eff["account"], "model": eff["model"], "status": "running" if job else "idle",
            "needs": bool(job and job.pending), "detail": True, "session_id": chat["id"],
            "started": job.started if job else None, "updated": chat.get("updated"),
            "activity": _activity(job)}


def _activity(job) -> str:
    """The latest thing a running agent said or did, in a line."""
    if job is None:
        return ""
    try:
        for ev in reversed(list(job.events)[-30:]):
            if ev.get("type") == "text" and ev.get("text"):
                return " ".join(ev["text"].split())[:160]
            if ev.get("type") == "tool":
                return f"{ev.get('name') or 'tool'} {str(ev.get('summary') or '')[:120]}".strip()
    except Exception:  # noqa: BLE001 - a line of status
        pass
    return ""


def _subagent_rows(s: dict, owner_name: str) -> list:
    """Claude's own subagents of this session and their workflows."""
    if not s.get("claude_session_id"):
        return []
    try:
        data = agents.session_agents(s)
    except Exception as e:  # noqa: BLE001
        print(f"[agent_tree] {e!r}", file=sys.stderr)
        return []
    rows = []

    def add(a: dict, run: "str | None") -> None:
        rows.append({"key": f"{s['id']}:{run + '::' if run else ''}{a.get('agent_id')}", "kind": "subagent",
                     "name": a.get("description") or a.get("agent_type") or "subagent",
                     "provider": "Claude", "model": a.get("model"), "status": a.get("status") or "done",
                     "needs": False, "detail": True, "session_id": s["id"], "agent_id": a.get("agent_id"),
                     "workflow": run, "started": a.get("started_at"), "updated": a.get("updated_at"),
                     "owner": owner_name, "activity": ""})
    for a in data.get("agents") or []:
        add(a, None)
    for w in data.get("workflows") or []:
        for a in w.get("agents") or []:
            add(a, w.get("run_id"))
    return rows


def _opaque_rows(s: dict, owner_name: str) -> list:
    """An agent's own sub-agents: only that they exist. Where the provider keeps a folder
    per sub-agent (bridge/providers.py subagent_home: Kimi Code), the folders; otherwise
    what its Subagent hooks told the bridge (rules' subagent_tracking: Codex's)."""
    native = s.get("agent_session_id")
    agent = profiles.effective(s)["agent"]
    p = providers.get(agent)
    if not native or agent == providers.CLAUDE:
        return []
    if not p.subagent_home:
        return _hooked_rows(s, owner_name, p.label)
    env, default = p.subagent_home
    home = os.path.expanduser(os.environ.get(env) or default)
    rows = []
    for path in glob.glob(os.path.join(glob.escape(home), "sessions", "*", glob.escape(native), "agents", "*")):
        name = os.path.basename(path)
        if name == "main":
            continue
        try:
            at = os.path.getmtime(path)
        except OSError:
            continue
        import time
        # A hook, when the rule's on, knows better than the folder's clock (bridge/rules.py).
        seen = rules.subagents_of(s["id"]).get(name)
        status = ("running" if not seen["ended"] else "done") if seen else (
            "running" if time.time() - at < _RECENT_S else "unknown")
        rows.append({"key": f"{s['id']}:opaque:{name}", "kind": "opaque", "name": name,
                     "provider": p.label, "status": status,
                     "needs": False, "detail": False, "started": at, "updated": at,
                     "owner": owner_name, "activity": ""})
    return rows


def _hooked_rows(s: dict, owner_name: str, provider: str) -> list:
    rows = []
    for name, seen in rules.subagents_of(s["id"]).items():
        at = seen.get("ended") or seen.get("started")
        rows.append({"key": f"{s['id']}:opaque:{name}", "kind": "opaque", "name": name,
                     "provider": provider, "status": "running" if not seen.get("ended") else "done",
                     "needs": False, "detail": False, "started": seen.get("started"), "updated": at,
                     "owner": owner_name, "activity": ""})
    return rows


def tree(chat: dict) -> list:
    """All the agents under this chat: helpers, and everyone's own subagents."""
    rows = []
    members = store.members_of(chat["id"])
    for m in members:
        rows.append(_member_row(m))
    for s in [chat, *members]:
        owner = "main" if s["id"] == chat["id"] else (s.get("title") or "helper")
        rows += _subagent_rows(s, owner)
        rows += _opaque_rows(s, owner)
    return rows


def _on_node(s: dict) -> "tuple[str, str] | None":
    """(node, its session there) for a chat whose turns run on a paired node."""
    from bridge import node_run
    nid = node_run.current(s)
    rsid = node_run.meta(s)["remote"].get(nid) if nid else None
    return (nid, str(rsid)) if nid and rsid else None


def _from_node(rows: list, local: str, there: str) -> list:
    """A node's rows for its session `there`, as rows of this machine's chat `local`."""
    out = []
    for r in rows if isinstance(rows, list) else []:
        if not isinstance(r, dict):
            continue
        r = dict(r)
        if r.get("kind") == "member":
            # Its helper is a session on that machine only: nothing here to open.
            r.update(detail=False, session_id=None)
        elif r.get("session_id") == there:
            r["session_id"] = local
        r["key"] = f"{local}:node:{r.get('key')}"
        out.append(r)
    return out


def _node_trees(node: str, pairs: list) -> dict:
    """{local id: rows} for these (local id, id there) chats on `node`, or {} when it won't say."""
    from bridge import node_client
    try:
        if not node_client.online(node):
            return {}
        got = node_client.api(node, "GET", "/local/tree", timeout=_NODE_TIMEOUT,
                              query="ids=" + ",".join(there for _, there in pairs)).get("trees") or {}
    except Exception as e:  # noqa: BLE001 - offline, refused, an older bridge: no rows
        print(f"[agent_tree] node {node[:8]}: {e!r}", file=sys.stderr)
        return {}
    return {local: _from_node(got.get(there) or [], local, there) for local, there in pairs}


def trees(ids: list, chat_id: int) -> dict:
    """chat id -> rows, for the chats a sidebar shows. Only chats with something to list."""
    out = {}
    remote: "dict[str, list]" = {}
    for sid in ids[:MAX_IDS]:
        s = store.get_session(sid)
        if not s or s["chat_id"] != chat_id or s.get("parent_session"):
            continue
        rows = tree(s)
        at = _on_node(s)
        if at:
            remote.setdefault(at[0], []).append((sid, at[1]))
        if rows:
            out[sid] = rows
    if remote:
        with ThreadPoolExecutor(max_workers=min(4, len(remote))) as pool:
            for got in pool.map(lambda kv: _node_trees(*kv), remote.items()):
                for sid, rows in got.items():
                    if rows:
                        out[sid] = out.get(sid, []) + rows
    return out
