"""Codex's driver: one turn on `codex app-server`, mapped onto the bridge's events.

Why app-server and not ACP. Codex used to run here through codex-acp, the ACP org's
adapter. It bundles its own codex (0.159 in the pin we had, eighteen releases behind
the 0.177 installed here), and ACP v1 can't say what app-server can: a real mid-turn
message (turn/steer), the model catalogue with each model's efforts (model/list),
the 5 h and weekly limits (account/rateLimits), instructions outside the chat
(developerInstructions), compaction. Codex's own IDE extension, t3code and Orca all
drive app-server for this; their notes are in .mystical/scratch/ref and the spec
(docs/superpowers/specs/codex-provider-parity.md).

Not done, on purpose:
- `experimentalApi`. Everything used here is in the stable v2 surface; a probe of
  0.177.4 ran it all without the flag.
- One long-lived server per session. Each turn is its own process, as with every
  other agent (acp.py's docstring); turn/steer covers the main reason to keep one.
- Emulating a mode by auto-answering approvals (t3code's rule too). A mode is a real
  approvalPolicy and sandbox pair (bridge/providers.py CODEX_MODES).
- request_user_input and MCP elicitation as cards. Codex only asks those in plan
  collaboration mode and from MCP servers' own forms; Mystical's questions go through
  the gateway's ask_user, whose call may block here (providers: block True, the relay's
  tool_timeout_sec is raised). They get an empty answer and a log row, so nothing hangs.
- An MCP tool call outside full-access is also an elicitation (_meta.codex_approval_kind
  "mcp_tool_call"). Mystical's own servers (runner.OWN_MCP) are accepted with no card in
  Auto and Full access (own_mcp_ok), as Claude's auto runs them; in Ask first and Read only,
  and for any other server, the call is a permission card like a command's.
  Found on a live turn: declining it as a form left chat_plan unreachable in auto.

The process, framing, kill and stderr tail are acp.Conn's: they don't depend on the
protocol. Unknown notifications are ignored; unknown requests get -32601.

TESTED_FLOOR is the oldest codex this was read against. An older one is refused with
"update Codex", not driven into an error mid-turn.

Stdlib only. Nothing here may raise into a turn.
"""

import difflib
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time

from bridge import acp, askcmd, providers
from bridge.acp import DEFER, AcpClosed, AcpError, Conn, _mask, _secrets

TESTED_FLOOR = (0, 177)
_CLIENT = {"name": "mystical-assistant", "title": "Mystical Assistant", "version": "1"}
# What the gateway relay may take per call: a card it shows can wait on a person.
MCP_TOOL_TIMEOUT = 3600
NEEDS_LOGIN = -32000              # the code acp uses for "sign in first": the runner parks on it
_IMAGE = {"image/png", "image/jpeg", "image/gif", "image/webp"}

_version: dict = {}               # exe path -> (version tuple or None, read at)


# ------- install -------------------------------------------------------------

def parse_version(out: "str | None") -> "tuple | None":
    m = re.search(r"(\d+)\.(\d+)(?:\.(\d+))?", out or "")
    return tuple(int(x) for x in m.groups(default="0")) if m else None


def version_of(exe: "str | None") -> "tuple | None":
    """`codex --version` as a tuple, cached for a minute. None when it can't say."""
    if not exe:
        return None
    hit = _version.get(exe)
    if hit and time.monotonic() - hit[1] < 60:
        return hit[0]
    v = None
    try:
        v = parse_version(subprocess.run([exe, "--version"], capture_output=True, text=True, timeout=10).stdout)
    except (OSError, subprocess.SubprocessError):
        v = None
    _version[exe] = (v, time.monotonic())
    return v


def version_problem(exe: "str | None") -> "str | None":
    return too_old(version_of(exe))


def too_old(v: "tuple | None") -> "str | None":
    if v is not None and v[:2] < TESTED_FLOOR:
        return (f"Codex {'.'.join(map(str, v))} is older than this bridge supports "
                f"({'.'.join(map(str, TESTED_FLOOR))}+). Update it: npm i -g @openai/codex")
    return None


# ------- permissions -------------------------------------------------------------

def policy(mode: "str | None") -> "dict | None":
    """The approvalPolicy and sandbox a Mystical mode id stands for, None for one it
    doesn't know. No mode: Codex's default, auto."""
    m = providers.mode("codex", mode or providers.CODEX_DEFAULT_MODE)
    return {"approvalPolicy": m["approval"], "sandbox": m["sandbox"]} if m else None


def own_mcp_ok(pol: dict) -> bool:
    """Whether Mystical's own MCP tools run with no card in this mode: Auto and Full access,
    as Claude's auto runs them. Ask first and Read only card each call, as Claude's default
    mode does (seen live: chat_plan is a permission card there)."""
    return pol["approvalPolicy"] != "untrusted" and pol["sandbox"] != "read-only"


def _sandbox_policy(sandbox: str, writable=()) -> dict:
    """turn/start's object form of a sandbox mode. `writable`: more roots a workspace-write
    turn may write, past its folder (the repo's git dirs, when the git level lets a commit be)."""
    if sandbox == "danger-full-access":
        return {"type": "dangerFullAccess"}
    if sandbox == "read-only":
        return {"type": "readOnly", "networkAccess": False}
    return {"type": "workspaceWrite", "networkAccess": True, **({"writableRoots": list(writable)} if writable else {})}


def mcp_config(servers) -> dict:
    """ACP-shaped MCP servers (gateway.acp_server's) as config.mcp_servers: what
    app-server takes per thread. Our relay's calls may wait on a person."""
    out = {}
    for s in servers or ():
        env = s.get("env")
        if isinstance(env, list):
            env = {e["name"]: e["value"] for e in env if isinstance(e, dict) and "name" in e}
        out[s["name"]] = {"command": s["command"], "args": list(s.get("args") or []),
                          "env": dict(env or {}), "tool_timeout_sec": MCP_TOOL_TIMEOUT,
                          "startup_timeout_sec": 30}
    return out


# ------- the model catalogue ------------------------------------------------------

def _models(conn, timeout=60) -> list:
    """Every listed model, following model/list's cursor."""
    out, cursor = [], None
    for _ in range(20):
        res = conn.request("model/list", {"cursor": cursor, "includeHidden": False}, timeout)
        out += [m for m in res.get("data") or [] if isinstance(m, dict) and not m.get("hidden")]
        cursor = res.get("nextCursor")
        if not cursor:
            break
    return out


def options_from(models: list) -> "tuple[list, dict]":
    """model/list in the shape acp_agents' options cache keeps (ACP config options),
    so every picker reads Codex the way it reads any agent; plus each model's efforts,
    which ACP has no place for."""
    default = next((m for m in models if m.get("isDefault")), models[0] if models else None)
    efforts = {m.get("model") or m.get("id"): [e.get("reasoningEffort") for e in m.get("supportedReasoningEfforts") or []
                                              if isinstance(e, dict) and e.get("reasoningEffort")]
               for m in models}
    every = []
    for m in models:
        for e in efforts.get(m.get("model") or m.get("id")) or []:
            if e not in every:
                every.append(e)
    opts = [{"id": "model", "category": "model", "type": "select",
             "currentValue": default and (default.get("model") or default.get("id")),
             "options": [{"value": m.get("model") or m.get("id"), "name": m.get("displayName") or m.get("model")}
                         for m in models]},
            {"id": "mode", "category": "mode", "type": "select", "currentValue": providers.CODEX_DEFAULT_MODE,
             "options": [{"value": m["value"], "name": m["name"]} for m in providers.CODEX_MODES]},
            {"id": "effort", "category": "thought_level", "type": "select",
             "currentValue": default and default.get("defaultReasoningEffort"),
             "options": [{"value": e, "name": e} for e in every]}]
    return opts, {"efforts": efforts,
                  "effort_default": {m.get("model") or m.get("id"): m.get("defaultReasoningEffort") for m in models}}


# ------- one turn ---------------------------------------------------------------

class Turn:
    """One turn's notifications mapped onto the job's events, and its approval
    requests turned into pending cards. Same rows acp.Turn writes, so every surface
    draws a Codex turn as it draws any other. Everything it hands the job is masked."""

    def __init__(self, job, label, hide=(), on_limits=None, on_compacted=None):
        self.job, self.label, self.hide = job, label, hide
        self.on_limits, self.on_compacted = on_limits, on_compacted
        self.text = self.thought = ""
        self.think_t0 = None
        self.tools = {}                  # itemId -> (name, t0, kind)
        self.sid = self.turn_id = None
        self.done = self.closing = False
        self.finished = threading.Event()
        self.status, self.error = None, None
        self.tool_after_text = False
        self.next = {}                   # a switch made mid-turn, for the next turn/start
        self.own_mcp_ok = True           # Mystical's own MCP tools run with no card (own_mcp_ok())
        self.tok_base = None              # the thread's total before this turn (spent())
        self.compacting = False          # this "turn" is a /compact: thread/compact/start
        self._lock = threading.RLock()

    def _add(self, ev):
        self.job.add(_mask(ev, self.hide))

    def spent(self, u):
        """What this turn has spent so far, in the four counters a Claude turn records
        (runner._USAGE_KEYS). `total` is the thread's, from its first turn, so the turn's
        spend is total less what the thread had before it: total - last on the turn's
        first update. A repeated update then changes nothing, where summing `last` would
        count it twice. OpenAI's inputTokens includes the cached ones."""
        tot, last = u.get("total") or {}, u.get("last") or {}
        keys = ("inputTokens", "cachedInputTokens", "cacheWriteInputTokens", "outputTokens")
        if not all(isinstance(tot.get(k, 0), int) and isinstance(last.get(k, 0), int) for k in keys) \
                or not isinstance(tot.get("inputTokens"), int):
            return None
        if self.tok_base is None:
            self.tok_base = {k: tot.get(k, 0) - last.get(k, 0) for k in keys}
        d = {k: max(0, tot.get(k, 0) - self.tok_base[k]) for k in keys}
        return {"in": max(0, d["inputTokens"] - d["cachedInputTokens"] - d["cacheWriteInputTokens"]),
                "out": d["outputTokens"], "cache_w": d["cacheWriteInputTokens"],
                "cache_r": d["cachedInputTokens"]}

    def flush(self):
        with self._lock:
            thought, text = _mask(self.thought.strip(), self.hide), _mask(self.text.strip(), self.hide)
            if thought:
                self.job.add({"type": "thinking", "ms": int((time.time() - (self.think_t0 or time.time())) * 1000),
                              "text": thought})
            if text:
                self.job.texts.append(text)
                self.job.add({"type": "text", "text": text})
                self.tool_after_text = False
            self.text = self.thought = ""
            self.think_t0 = None

    # -- notifications ---------------------------------------------------------

    def on_notify(self, method, p):
        if p.get("threadId") and self.sid and p["threadId"] != self.sid:
            return                        # a sub-agent's own thread: its parent's items say enough
        getattr(self.job, "talking", lambda: None)()    # a council seat's job has no stream to wake
        self.job.last_at = time.time()
        with self._lock:
            self._on(method, p)

    def _on(self, method, p):
        job = self.job
        if method == "item/agentMessage/delta":
            if self.thought:
                self.flush()
            self.text += p.get("delta") or ""
        elif method in ("item/reasoning/summaryTextDelta", "item/reasoning/textDelta"):
            if self.text:
                self.flush()
            self.think_t0 = self.think_t0 or time.time()
            self.thought += p.get("delta") or ""
        elif method == "item/started":
            self._started(p.get("item") or {})
        elif method == "item/completed":
            self._completed(p.get("item") or {})
        elif method == "turn/started":
            self.turn_id = (p.get("turn") or {}).get("id") or self.turn_id
        elif method == "turn/completed":
            t = p.get("turn") or {}
            self.status = t.get("status")
            self.error = (t.get("error") or {}).get("message") or self.error
            self.finished.set()
        elif method == "turn/plan/updated":
            job.todos = _mask([{"content": s.get("step"), "status": _plan_status(s.get("status")),
                                "activeForm": s.get("step")} for s in p.get("plan") or []
                               if isinstance(s, dict)], self.hide)
            try:
                from bridge import chatplan     # mirrored into the Work list, as an ACP plan is
                chatplan.from_todos(job.store_session_id, job.todos, job)
            except Exception as e:  # noqa: BLE001 - a plan never fails a turn
                print(f"[codex] plan: {e!r}", file=sys.stderr)
        elif method == "thread/tokenUsage/updated":
            u = p.get("tokenUsage") or {}
            last = u.get("last") or {}
            if isinstance(last.get("inputTokens"), int):
                job.ctx_tokens = last["inputTokens"] + int(last.get("outputTokens") or 0)
            if isinstance(u.get("modelContextWindow"), int):
                job.ctx_window = u["modelContextWindow"]
            spent = self.spent(u)
            if spent:                    # the Answer's footer reads it, as it reads a Claude turn's
                job.tokens = spent
        elif method == "account/rateLimits/updated":
            if self.on_limits:
                try:
                    self.on_limits(p.get("rateLimits") or p)
                except Exception as e:  # noqa: BLE001 - a meter never fails a turn
                    print(f"[codex] limits: {e!r}", file=sys.stderr)
        elif method == "thread/compacted":
            self._add({"type": "log", "src": "codex", "text": f"{self.label} compacted its context"})
            if self.on_compacted:
                self.on_compacted()
            if self.compacting:
                self.status = "completed"
                self.finished.set()
        elif method == "model/rerouted":
            to = p.get("toModel") or p.get("model")
            if to:
                job.model = to
                self._add({"type": "log", "src": "codex", "text": f"{self.label} switched to {to}"})
        elif method == "error":
            err = p.get("error") or {}
            if not p.get("willRetry"):
                self.error = err.get("message") or self.error

    def _started(self, it):
        kind, iid = it.get("type"), it.get("id")
        row = _row(it)
        if not row:
            return
        self.flush()
        self.tool_after_text = True
        self.tools[iid] = (row["name"], time.time(), kind)
        self._add({"type": "tool", "id": iid, **row})

    def _completed(self, it):
        kind, iid = it.get("type"), it.get("id")
        if kind == "agentMessage":
            if not self.text and it.get("text") and not any(it.get("text") == t for t in self.job.texts):
                self.text = it["text"]       # no deltas came (a resumed item): the whole message
            self.flush()
            return
        if kind == "contextCompaction":
            return
        if iid not in self.tools:
            row = _row(it)
            if not row:
                return
            self.flush()
            self.tools[iid] = (row["name"], time.time(), kind)
            self._add({"type": "tool", "id": iid, **row})
        _, t0, _ = self.tools.pop(iid)
        ev = {"type": "tool_done", "id": iid}
        ms = it.get("durationMs") or int((time.time() - t0) * 1000)
        if ms:
            ev["ms"] = int(ms)
        status = str(it.get("status") or "")
        if status in ("failed", "declined", "interrupted") or (kind == "commandExecution" and it.get("exitCode") not in (None, 0)):
            ev["is_error"] = True
        if kind == "commandExecution":
            ev["output"] = (it.get("aggregatedOutput") or "")[-4000:]
        elif kind == "fileChange":
            patch = _patch(it.get("changes") or [])
            if patch:
                ev["patch"] = patch
        elif kind == "mcpToolCall":
            res = it.get("result") or {}
            text = "\n".join(c.get("text") or "" for c in res.get("content") or [] if isinstance(c, dict))
            if it.get("error"):
                text = str((it.get("error") or {}).get("message") or "")
            if text:
                ev["stat"] = f"{len(text.splitlines())} lines"
        self._add(ev)

    # -- requests ----------------------------------------------------------------

    def on_request(self, rid, method, p):
        if method == "item/tool/requestUserInput":
            self._add({"type": "log", "src": "codex",
                       "text": f"{self.label} asked a question Mystical can't show; it was told to go on without one."})
            return {"answers": {}}
        tool_call = method == "mcpServer/elicitation/request" and _mcp_tool_call(p)
        if tool_call and self.own_mcp_ok and p.get("serverName") in _own_mcp():
            # Codex asks before every MCP tool call outside full-access. Mystical's own
            # servers are the bridge's tools, which Claude and the ACP agents call with
            # no card; each one that acts asks on its own (gateway cards).
            return _decision(method, p, "accept")
        if method == "mcpServer/elicitation/request" and not tool_call:
            self._add({"type": "log", "src": "codex",
                       "text": f"An MCP server asked {self.label} for a form; declined (Mystical doesn't show those)."})
            return {"action": "decline", "content": None, "_meta": None}
        if method not in ("item/commandExecution/requestApproval", "item/fileChange/requestApproval",
                          "item/permissions/requestApproval", "mcpServer/elicitation/request"):
            raise AcpError(-32601, f"not supported: {method}")
        with self._lock:   # vs. Stop and the turn's end: a card is cancelled there or never made
            if self.job.interrupted or self.done:
                return _decision(method, p, "cancel")
            self.flush()
            name, summary, inp = _card_of(method, p, self.tools)
            card = _mask({"request_id": f"cx-{rid}", "kind": "permission", "tool_name": name,
                          "summary": summary, "input": inp}, self.hide)
            command = _command(method, p, card, self.hide)
            card.update(command)
            self.job.add_pending({**card, "codex_rpc_id": rid, "codex_method": method, "codex_params": p,
                                  "at": time.time()})
            self.job.add({"type": "permission", "request_id": card["request_id"], "tool_name": name,
                          "summary": card["summary"], "scopes": ["turn"], **command})
        self.job.awaiting("permission")
        return DEFER


def _plan_status(s) -> str:
    return {"inProgress": "in_progress", "completed": "completed", "pending": "pending"}.get(str(s), str(s or "pending"))


def _row(it) -> "dict | None":
    """A tool row's name and words for one of Codex's items; None for what isn't a tool."""
    kind = it.get("type")
    if kind == "commandExecution":
        cmd = str(it.get("command") or "")
        return {"name": "Bash", "summary": cmd[:200], "detail": cmd}
    if kind == "fileChange":
        paths = [str(c.get("path")) for c in it.get("changes") or [] if isinstance(c, dict) and c.get("path")]
        return {"name": "Edit", "summary": ", ".join(paths[:3])[:200]}
    if kind == "mcpToolCall":
        return {"name": f"mcp__{it.get('server')}__{it.get('tool')}", "summary": _args(it.get("arguments"))}
    if kind == "dynamicToolCall":
        return {"name": str(it.get("tool") or "tool"), "summary": _args(it.get("arguments"))}
    if kind == "webSearch":
        return {"name": "WebSearch", "summary": str(it.get("query") or "")[:200]}
    if kind == "collabAgentToolCall":
        return {"name": "Agent", "summary": f"{it.get('tool')}: {it.get('prompt') or ''}"[:200]}
    if kind == "imageView":
        return {"name": "Read", "summary": str(it.get("path") or "")[:200]}
    return None


def _args(a) -> str:
    if isinstance(a, dict):
        return ", ".join(f"{k}={v}" for k, v in list(a.items())[:3])[:200]
    return str(a or "")[:200]


def _patch(changes) -> list:
    lines = []
    for c in changes:
        if not isinstance(c, dict):
            continue
        diff = str(c.get("diff") or "")
        if diff.startswith(("---", "@@", "diff")) or "\n@@" in diff:
            lines += [ln for ln in diff.splitlines() if not ln.startswith(("--- ", "+++ ", "diff "))]
        elif diff:            # an added or deleted file: its text
            sign = "-" if (c.get("kind") or {}).get("type") == "delete" else "+"
            lines += list(difflib.unified_diff([], diff.splitlines(), lineterm="", n=3))[2:] if sign == "+" \
                else [f"-{ln}" for ln in diff.splitlines()]
    return lines[:400] + ["…"] if len(lines) > 400 else lines


def _card_of(method, p, tools) -> tuple:
    if method == "item/commandExecution/requestApproval":
        cmd = str(p.get("command") or "")
        return "Bash", (cmd or str(p.get("reason") or ""))[:200], \
            {"command": cmd, "cwd": p.get("cwd"), "reason": p.get("reason")}
    if method == "item/fileChange/requestApproval":
        name, _, _ = tools.get(p.get("itemId"), ("Edit", 0, None))
        return "Edit", str(p.get("reason") or name)[:200], {"reason": p.get("reason"), "grantRoot": p.get("grantRoot")}
    if method == "mcpServer/elicitation/request":
        meta = p.get("_meta") or {}
        name = f"mcp__{p.get('serverName')}__{meta.get('tool_name') or 'tool'}"
        return name, str(p.get("message") or name)[:200], {"server": p.get("serverName"),
                                                           "tool": meta.get("tool_name"),
                                                           "params": meta.get("tool_params")}
    want = p.get("permissions") or {}
    what = " and ".join(k for k in ("network", "fileSystem") if want.get(k)) or "more access"
    return "Permissions", f"{what}: {p.get('reason') or ''}"[:200], {"permissions": want, "reason": p.get("reason")}


def _command(method, p, card, hide) -> dict:
    """What a card about a command says of it (bridge/askcmd.py), from the masked `card`.
    Codex may ask about a command it doesn't restate (a host it wants to reach): then the
    card has the reason alone, and says the command is missing."""
    if method != "item/commandExecution/requestApproval":
        return {}
    text, inp, net = str(p.get("command") or ""), card["input"], p.get("networkApprovalContext")
    ask = ""
    if p.get("kind") == "writeStdin":
        ask = "Send input to this running command?"
    elif isinstance(net, dict) and net.get("host"):
        ask = _mask(f"Let this command reach {net['host']}?", hide)
    return askcmd.fields(inp["command"], card["summary"], complete=bool(text), cwd=inp.get("cwd"),
                         reason=inp.get("reason"), ask=ask, masked=inp["command"] != text)


def _mcp_tool_call(p) -> bool:
    """An elicitation that is Codex asking to run an MCP tool (its _meta says so),
    not a server's own form."""
    meta = p.get("_meta")
    return isinstance(meta, dict) and meta.get("codex_approval_kind") == "mcp_tool_call"


def _own_mcp() -> tuple:
    from bridge.runner import OWN_MCP    # here: runner imports this module
    return OWN_MCP


def _decision(method, p, decision) -> dict:
    """The answer app-server takes for one approval kind."""
    if method == "mcpServer/elicitation/request":
        if not decision.startswith("accept"):
            return {"action": decision, "content": None, "_meta": None}
        form = p.get("requestedSchema") if isinstance(p.get("requestedSchema"), dict) else {}
        if form.get("required"):
            return {"action": "cancel", "content": None, "_meta": None}   # a form we can't fill
        return {"action": "accept", "content": {},
                "_meta": {"persist": "session"} if decision == "acceptForSession" else None}
    if method == "item/permissions/requestApproval":
        want = p.get("permissions") or {}
        granted = {k: v for k, v in want.items() if v} if decision in ("accept", "acceptForSession") else {}
        return {"permissions": granted, "scope": "session" if decision == "acceptForSession" else "turn"}
    return {"decision": decision}


# ------- driver API (bridge/providers.py DRIVER_API) ----------------------------------

def _settle(job, card, decision, note=True) -> bool:
    try:
        job.pending.remove(card)
    except ValueError:
        return False
    if card.get("gateway"):
        return True
    job.conn.reply(card["codex_rpc_id"], _decision(card["codex_method"], card.get("codex_params") or {}, decision))
    if note:
        job.add({"type": "permission_resolved", "request_id": card["request_id"],
                 "behavior": "allow" if decision.startswith("accept") else "deny",
                 **({"scope": "turn"} if decision == "acceptForSession" else {})})
    return True


def _cancel_cards(job, note):
    while [c for c in job.pending if not c.get("gateway")]:
        for card in [c for c in list(job.pending) if not c.get("gateway")]:
            _settle(job, card, "cancel", note)


def answer(job, request_id, allow: bool, scope: str = "", card: "dict | None" = None) -> bool:
    """A click on a card. "turn"/"chat" scope is acceptForSession: the session is
    this turn's app-server, so it reaches the end of the turn. `card`: the one the
    caller checked, never another that has its id by now."""
    card = card or next((p for p in list(job.pending) if p.get("request_id") == request_id), None)
    if card is None:
        return False
    return _settle(job, card, ("acceptForSession" if scope else "accept") if allow else "decline")


def cancel(job, grace: float) -> bool:
    """Stop: turn/interrupt, every card `cancel`, the group killed after `grace`."""
    conn, turn = job.conn, job.turn
    if conn is None or conn._closed or turn is None:
        return False
    with turn._lock:
        if turn.done:
            return False
        job.interrupted = True
    timer = job._interrupt_timer
    if not (timer and timer.is_alive()):
        job._interrupt_timer = timer = threading.Timer(grace, conn.kill)
        timer.daemon = True
        timer.start()
    if turn.sid and turn.turn_id:
        threading.Thread(target=_quiet, args=(conn, "turn/interrupt",
                                              {"threadId": turn.sid, "turnId": turn.turn_id}), daemon=True).start()
    _cancel_cards(job, note=True)
    return True


def _quiet(conn, method, params):
    try:
        conn.request(method, params, 10)
    except (AcpError, AcpClosed):
        pass


def steer(job, text, images=None) -> bool:
    """turn/steer: the message joins the running turn. False when there is none to
    join (it just ended, or hasn't started), so the caller queues it."""
    conn, turn = job.conn, job.turn
    if conn is None or conn._closed or turn is None or not (turn.sid and turn.turn_id):
        return False
    with turn._lock:
        if turn.done or turn.closing or job.interrupted or turn.finished.is_set():
            return False
    try:
        conn.request("turn/steer", {"threadId": turn.sid, "expectedTurnId": turn.turn_id,
                                    "input": _input(text, images)}, 15)
        return True
    except (AcpError, AcpClosed):
        return False


def set_options(job, model=None, mode=None, effort=None) -> bool:
    """A live switch. app-server takes a model, effort or policy on turn/start, so a
    switch mid-turn holds for the next one (the saved pick does that anyway); it says
    so in the turn, and returns False: nothing changed in the running turn."""
    turn = job.turn
    if turn is None or turn.done:
        return False
    picks = {k: v for k, v in (("model", model), ("mode", mode), ("effort", effort)) if v}
    if mode and policy(mode) is None:
        picks.pop("mode")
    if not picks:
        return False
    turn.next.update(picks)
    job.add({"type": "log", "src": "codex", "text": "Codex takes " + ", ".join(f"{k} {v}" for k, v in picks.items())
             + " from its next turn"})
    return False


def pause_for_card(job) -> bool:
    """Codex's MCP calls may block (tool_timeout_sec), so a gateway card never pauses a turn."""
    return False


def card_answered(job, text) -> None:
    """A blocking card's answer is the tool call's result, not a next prompt."""


def _input(text, images=None) -> list:
    out = [{"type": "text", "text": text, "text_elements": []}]
    for p in images or ():
        if (mimetypes.guess_type(p)[0] or "") in _IMAGE and os.path.isfile(p):
            out.append({"type": "localImage", "path": p})
    return out


def _hello(conn, env, label, login_hint, timeout=60):
    """initialize, initialized, and a login. A key account with no login in its home
    signs in with its key (OPENAI_API_KEY in its env) once; anything else without one
    is NEEDS_LOGIN, so the runner parks the turn for a sign-in."""
    conn.request("initialize", {"clientInfo": _CLIENT}, timeout)
    conn.notify("initialized", {})
    acct = conn.request("account/read", {"refreshToken": False}, timeout)
    if acct.get("account") is None and acct.get("requiresOpenaiAuth"):
        key = env.get("OPENAI_API_KEY") or env.get("CODEX_API_KEY")
        if not key:
            raise AcpError(NEEDS_LOGIN, f"{label} needs a login. {login_hint}")
        conn.request("account/login/start", {"type": "apiKey", "apiKey": key}, timeout)


def _open(conn, turn, job, cwd, sid, on_session, params, instructions):
    """Start or resume the thread. Resume tries thread/unarchive once on "archived";
    one that won't resume at all (no rollout, gone) starts fresh, and says so."""
    if sid:
        for attempt in (0, 1):
            try:
                conn.request("thread/resume", {"threadId": sid, "excludeTurns": True, **params}, 120)
                return sid, False
            except AcpError as e:
                if attempt == 0 and "archived" in str(e).lower():
                    try:
                        conn.request("thread/unarchive", {"threadId": sid}, 30)
                        continue
                    except AcpError:
                        pass
                turn._add({"type": "log", "src": "codex",
                           "text": f"{turn.label} couldn't reopen its earlier thread ({e}); this turn starts a new one "
                                   "without that history."})
                break
    res = conn.request("thread/start", {**params, **({"developerInstructions": instructions} if instructions else {})}, 120)
    new = (res.get("thread") or {}).get("id")
    if on_session:
        on_session(new)        # before the prompt: the id survives a crash
    return new, True


def run_turn(job, *, argv, env, cwd, label, login_hint, text, agent_session_id, opts,
             on_spawn=None, on_session=None, cache=None, auth_method=None, mcp_servers=(),
             instructions=None, images=(), on_limits=None, on_compacted=None, on_fresh=None,
             writable=()) -> None:
    """One prompt on a fresh app-server. Never raises: the job ends done, stopped or
    error, with every card answered and the process group gone.

    instructions: developerInstructions for a new thread (a resumed thread keeps the
    ones it started with). on_fresh(text) -> text: called when the thread is new
    (first turn, or one that wouldn't resume), so the caller can put back what a
    resumed thread would have known. opts as acp.run_turn's: model, permission_mode,
    effort, and must (the knobs that must apply, else no prompt). writable: absolute roots
    a workspace-write turn may also write (Codex keeps every .git read-only in that sandbox,
    so without the repo's git dirs here a commit the git level allows still fails)."""
    turn = job.turn = Turn(job, label, _secrets(env), on_limits, on_compacted)
    conn = None
    try:
        mode = opts.get("permission_mode")
        pol = policy(mode)
        if pol is None:
            if "permission_mode" in (opts.get("must") or ()):
                return acp._fail(job, f"{label} has no mode {mode!r}, so the prompt wasn't sent.")
            job.add({"type": "log", "src": "codex", "text": f"{label} has no mode {mode!r}; using Auto"})
            pol = policy(None)
        turn.own_mcp_ok = own_mcp_ok(pol)
        conn = job.conn = Conn(argv, env=env, cwd=cwd, on_notify=turn.on_notify, on_request=turn.on_request)
        if on_spawn:
            on_spawn(conn)
        _hello(conn, env, label, login_hint)
        # No model picked: model/list's default, never config.toml's `model`, which goes
        # stale when a model leaves the catalogue (gpt-5.5, 2026-12-15: a chat switched to
        # Codex failed its first turn on it). The picker's AGENT DEFAULT names this one too.
        model = opts.get("model")
        try:
            listed = _models(conn) if (cache or not model) else []
            if cache:
                o, extra = options_from(listed)
                cache(o, None, None, extra=extra)
            if not model:
                d = next((m for m in listed if m.get("isDefault")), listed[0] if listed else None)
                model = d and (d.get("model") or d.get("id"))
        except Exception as e:  # noqa: BLE001 - a picker cache never fails a turn
            print(f"[codex] model list: {e!r}", file=sys.stderr)
        config = {"mcp_servers": mcp_config(mcp_servers)} if mcp_servers else {}
        if pol["sandbox"] == "workspace-write":
            config["sandbox_workspace_write"] = {"network_access": True,
                                                 **({"writable_roots": list(writable)} if writable else {})}
        if opts.get("effort"):
            config["model_reasoning_effort"] = opts["effort"]
        params = {"cwd": cwd, **pol, **({"model": model} if model else {}),
                  **({"config": config} if config else {})}
        sid, fresh = _open(conn, turn, job, cwd, agent_session_id, on_session, params, instructions)
        turn.sid = job.agent_session_id = sid
        if fresh and on_fresh:
            text = on_fresh(text)
        if job.interrupted:
            return _end(job, turn, None)
        if text.strip() == "/compact" and not fresh:
            # Codex's own compaction, not the words "/compact" to the model.
            turn.compacting = True
            conn.request("thread/compact/start", {"threadId": sid}, 120)
            while not turn.finished.wait(0.5):
                if conn._closed or job.interrupted:
                    break
            if turn.status == "completed" and not job.texts:
                job.texts.append("Compacted.")
            return _end(job, turn, turn.status)
        start = {"threadId": sid, "input": _input(text, images), "approvalPolicy": pol["approvalPolicy"],
                 "sandboxPolicy": _sandbox_policy(pol["sandbox"], writable)}
        if model:
            start["model"] = model
        if opts.get("effort"):
            start["effort"] = opts["effort"]
        res = conn.request("turn/start", start, 120)
        turn.turn_id = (res.get("turn") or {}).get("id") or turn.turn_id
        # No timeout here: the watchdog owns hangs, and Stop owns the rest.
        while not turn.finished.wait(0.5):
            if conn._closed or (job.interrupted and turn.turn_id is None):
                break
        _end(job, turn, turn.status)
    except Exception as e:  # noqa: BLE001 - never raises
        turn.flush()
        job.needs_login = isinstance(e, AcpError) and e.code == NEEDS_LOGIN
        if job.interrupted:
            acp._stopped(job)
        elif isinstance(e, AcpClosed) and job.timed_out:
            from bridge import config as cfg
            mins = int((getattr(job, "hang_timeout", None) or cfg.RUN_TIMEOUT) // 60)
            acp._fail(job, f"⏱️ No output for {mins} min — killed as hung.")
        elif job.needs_login:
            acp._fail(job, str(e))
        else:
            acp._fail(job, acp._why(e, conn, label, login_hint))
    finally:
        with turn._lock:
            turn.done = True
        if conn:
            _cancel_cards(job, note=False)
            conn.close()
        if job._interrupt_timer:
            job._interrupt_timer.cancel()


def _end(job, turn, status):
    turn.flush()
    job.result = job.texts[-1] if job.texts else ""
    if turn.tool_after_text:
        job.result = ""
    if job.interrupted or status == "interrupted":
        return acp._stopped(job)
    if status == "failed" or (status is None and job.conn is not None and job.conn._closed):
        return acp._fail(job, f"{turn.label}: {turn.error or 'the turn failed'}"
                         + (f"\n{job.conn.tail()}" if status is None and job.conn.tail() else ""))
    job.status, job.elapsed = "done", int(time.time() - job.started)
    job.add({"type": "result", "result": job.result, "cost": job.cost, "elapsed": job.elapsed, "is_error": False})


def read_limits(*, argv, env, timeout=30) -> dict:
    """The account's meter with no turn: initialize, account/read, account/rateLimits/read.
    Reads only; never signs in (a key account with no login yet reads as signed out),
    and starts no thread. excludeResetCreditDetails: a background poll, so the server
    skips the reset-credit detail lookup; the count still comes. Returns
    {"ok": True, "limits": <GetAccountRateLimitsResponse>, "plan": ...} or
    {"ok": False, "signed_out": bool, "error": str}. Never raises."""
    tmp = tempfile.mkdtemp(prefix="mystical-codex-limits-")
    conn = None
    try:
        conn = Conn(argv, env=env, cwd=tmp, on_notify=lambda m, p: None,
                    on_request=lambda rid, m, p: (_ for _ in ()).throw(AcpError(-32601, m)))
        conn.request("initialize", {"clientInfo": _CLIENT}, timeout)
        conn.notify("initialized", {})
        acct = conn.request("account/read", {"refreshToken": False}, timeout)
        if acct.get("account") is None:
            return {"ok": False, "signed_out": True, "error": "not signed in"}
        got = conn.request("account/rateLimits/read", {"excludeResetCreditDetails": True}, timeout)
        return {"ok": True, "limits": got, "plan": (acct.get("account") or {}).get("planType")}
    except Exception as e:  # noqa: BLE001 - a meter read reports, never raises
        return {"ok": False, "signed_out": False, "error": str(e)[:300]}
    finally:
        if conn:
            conn.close()
        shutil.rmtree(tmp, ignore_errors=True)


def probe(*, argv, env, label, login_hint, timeout=120, auth_method=None) -> dict:
    """TEST: initialize, the login, model/list. No thread: a probe must not start the
    user's MCP servers (t3code's rule), and it keeps nothing in Codex's history."""
    tmp = tempfile.mkdtemp(prefix="mystical-codex-probe-")
    conn = None
    try:
        conn = Conn(argv, env=env, cwd=tmp, on_notify=lambda m, p: None,
                    on_request=lambda rid, m, p: (_ for _ in ()).throw(AcpError(-32601, m)))
        _hello(conn, env, label, login_hint, timeout)
        o, extra = options_from(_models(conn, timeout))
        return {"ok": True, "options": o, "modes": None, "models": None, "extra": extra}
    except Exception as e:  # noqa: BLE001 - a TEST reports, never raises
        return {"ok": False, "error": acp._why(e, conn, label, login_hint) if not (
                    isinstance(e, AcpError) and e.code == NEEDS_LOGIN) else str(e),
                "needs_login": isinstance(e, AcpError) and e.code == NEEDS_LOGIN, "options": [], "modes": None}
    finally:
        if conn:
            conn.close()
        shutil.rmtree(tmp, ignore_errors=True)
