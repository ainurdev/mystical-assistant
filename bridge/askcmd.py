"""The command a permission card asks about: one record, whole, the same for every agent.

Allow approves all of a command, so its card has to show all of it. Each runtime used to
cut its own way: Claude's at 16,000 characters, Codex's and an ACP agent's at a 200
character summary, a git level's ask at 2,000 with the reason drawn where the command
belongs. A cut text looks exactly like a short command, and the tail is where the
`&& git push` sits.

On the wire (a `permission` event, and the same card in Job.pending) the text is the card's
`detail`, or its `summary` when that already is the whole command, as it always was, so an
older dashboard following a newer machine still reads it. Beside it rides `cmd`, what is
known about that text:
    complete  the agent sent this as the whole command. False: only a summary is known,
              and no surface may present it as the command.
    digest    names this exact text. Whatever is worked out about a command (an
              explanation) belongs to its digest, never to the card alone.
    cwd, reason   where it runs and why it asks, when the agent said so
    ask       the question to put, when it isn't "Run this command?"
    masked    protected values are drawn as ***
    argv      it came as a list of arguments, quoted here for a shell
No `cmd` means the card isn't about one (a file edit, an MCP call, a plan), unless it carries
`unclear`: an ACP agent names a call by a title of its own choosing, and a card with no
command, no file and no stated kind could be either. Such a card is never called a command
(find() has nothing for it), and never offered as if all of it were known.

For code that works on a pending command (its explanation): find(session, job, request) is
the way in. All three are needed, because agents number requests per turn (`cx-1` is in
every Codex turn). It returns None once the card is answered, so ask again before showing a
late result and compare digests. The text is what the user sees: Codex's and ACP's protected
values are masked already, Claude's command is as it wrote it, so anything that leaves this
machine goes through team.redact first.

Display and lookup only: what runs is the request the agent holds (Job.respond), never this.
Stdlib only; best-effort callers can rely on it not raising for any JSON-shaped input.
"""

import hashlib
import shlex

_META = ("cwd", "reason", "ask", "masked", "argv")
# Raw protocol state an adapter keeps on its pending card to answer it. It is unmasked, so
# it stays in the process: Job.snapshot sends cards without it.
# What a call that isn't a shell one says of itself: ACP's kinds (read and search aren't here,
# agents give those to `cat` and `grep` too), the inputs of file, web and search tools, and
# the text editor tool, whose `command` is a verb.
_OTHER_KINDS = ("edit", "delete", "move", "fetch", "think", "switch_mode")
_PATHS = ("path", "file_path", "filePath", "filepath", "absolute_path", "notebook_path")
_OTHER_INPUT = _PATHS + ("url", "query", "pattern")
_MAY_RUN = ("command", "cmd", "script", "shell", "args", "argv", "code")
_EDITOR = ("view", "create", "str_replace", "insert", "undo_edit")
_PRIVATE = ("codex_params", "codex_method", "codex_rpc_id", "acp_rpc_id", "options")


def text_of(value) -> "tuple[str, bool]":
    """(command, came as argv) from what an agent put in a command field. A list is quoted
    for a shell: joined with spaces, `["rm", "a b"]` would read as two files."""
    if isinstance(value, list) and value:
        return shlex.join(str(v) for v in value), True
    return (value, False) if isinstance(value, str) else ("", False)


def _editor(inp: dict) -> bool:
    return inp.get("command") in _EDITOR and any(inp.get(k) for k in _PATHS)


def of_input(inp) -> "tuple[str, bool]":
    """text_of the command in a tool's raw input, under either name agents give it."""
    if not isinstance(inp, dict) or _editor(inp):
        return "", False
    return text_of(inp.get("command") or inp.get("cmd"))


def unclear(inp, kind: "str | None" = None) -> bool:
    """Whether a call with no command in it could still be one: nothing says what it is."""
    inp = inp if isinstance(inp, dict) else {}
    if kind in _OTHER_KINDS or _editor(inp):
        return False
    return not any(inp.get(k) for k in _OTHER_INPUT) or any(k in inp for k in _MAY_RUN)


def fields(text: str, summary: str, *, complete: bool = True, **meta) -> dict:
    """What a card about a command carries besides its name and `summary`."""
    text = text or summary
    out = {"complete": bool(complete), "digest": digest(text)}
    out.update({k: v for k, v in meta.items() if k in _META and v})
    return {**({"detail": text} if text != summary else {}), "cmd": out}


def digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8", "surrogatepass")).hexdigest()[:16]


def of_claude(tool: str, req: dict) -> dict:
    """fields() for a can_use_tool request, {} when it isn't a command. Claude names no
    directory for one, and its shell may have moved off the turn's, so none is claimed."""
    from bridge import transcript_jsonl
    inp = req.get("input")
    text = inp.get("command") if isinstance(inp, dict) and not tool.startswith("mcp__") else None
    if not isinstance(text, str) or not text:
        return {}
    why = req.get("decision_reason")
    return fields(text, transcript_jsonl._summarize_tool(tool, inp),   # noqa: SLF001
                  reason=why.strip() if isinstance(why, str) else "")


def wire(entry: dict, cut: int = 0) -> dict:
    """A pending card's own fields(), or the ones its raw input gives when an older bridge
    on a paired machine made it: Bash with no command there (Codex sent none) is a summary
    only, never a whole command. {} when it isn't about a command, or nothing says it is.
    `cut`: the length that machine cut the input's texts at."""
    if isinstance(entry.get("cmd"), dict):
        return {k: entry[k] for k in ("detail", "cmd") if entry.get(k) is not None}
    if entry.get("kind") != "permission":
        return {}
    inp = entry["input"] if isinstance(entry.get("input"), dict) else {}
    text, argv = of_input(inp)
    rid, summary = str(entry.get("request_id") or ""), str(entry.get("summary") or "")
    acp, git = rid.startswith("acp-"), rid.startswith("gw-")
    if not text if acp else entry.get("tool_name") != "Bash":
        return {}     # an ACP card's name is its title: it never makes it a command
    # A git level's ask was cut at 2,000, and kept its reason in `detail`.
    whole = bool(text) and not (git and len(text) >= 2000) and not (cut and not argv and len(text) >= cut)
    say = lambda *ks: next((inp[k] for k in ks if isinstance(inp.get(k), str) and inp[k]), "")  # noqa: E731
    return fields(text, summary, complete=whole, argv=argv, cwd=say("cwd", "workdir"),
                  reason=say("reason", "justification") or (str(entry.get("detail") or "") if git else ""))


def about(entry: dict, cut: int = 0) -> dict:
    """What a card is known to ask: its wire(), else `unclear` for an ACP agent's."""
    got = wire(entry, cut)
    if got or entry.get("kind") != "permission" or not str(entry.get("request_id") or "").startswith("acp-"):
        return got
    said = entry.get("unclear")
    return {"unclear": said if isinstance(said, bool) else unclear(entry.get("input"))}


def wants(entry: dict) -> str:
    """A permission card in one line. An `unclear` one isn't said to run anything, and helpers for a
    paired folder (`target`, node_helpers.card_text) are asked for in the card's own words."""
    what = entry.get("summary") or entry.get("tool_name") or "a tool"
    if entry.get("target"):
        return f"asks: {what}?"
    return f"wants your OK for {what}" if about(entry).get("unclear") else f"wants to run {what}"


def told(entry: dict, cut: int = 0) -> dict:
    """The card with about() on it, from a machine that may not have put it there."""
    got = about(entry, cut)
    # An older `detail` goes: a git level's ask kept its reason there, not the command.
    return {**{k: v for k, v in entry.items() if k != "detail" or "cmd" not in got}, **got} if got else entry


def record(entry: dict) -> "dict | None":
    """The command a card asks about, with its text: {text, complete, digest, …}."""
    got = wire(entry)
    if not got:
        return None
    return {"text": str(got.get("detail") or entry.get("summary") or ""), **got["cmd"]}


def find(session_id: str, job_id: str, request_id: str) -> "dict | None":
    """The command waiting on you behind exactly this card, or None: another session's job,
    an answered card and a card that isn't a command all read the same. A turn on a paired
    machine is found by its ids here."""
    from bridge import runner
    job = runner.get_job(job_id) if job_id else None
    if job is None or not session_id or job.store_session_id != session_id:
        return None
    with job._lock:   # noqa: SLF001 — the pending list is the job's own
        entry = next((dict(p) for p in job.pending if p.get("request_id") == request_id), None)
    got = record(entry) if entry and entry.get("kind") == "permission" else None
    return got and {**got, "session_id": session_id, "job_id": job_id, "request_id": request_id,
                    "tool_name": entry.get("tool_name") or ""}


def backfill(ev: dict, pending: list) -> dict:
    """A permission event from a machine on older code, with what its pending card still
    says of the command. Any other event comes back as it was."""
    if ev.get("type") != "permission" or ev.get("cmd") or "unclear" in ev:
        return ev
    entry = next((p for p in pending if isinstance(p, dict) and p.get("request_id") == ev.get("request_id")), None)
    got = about(entry) if entry else {}
    return {**{k: v for k, v in ev.items() if k != "detail" or "cmd" not in got}, **got} if got else ev


def board(got: dict) -> dict:
    """A Butler's board or Retrospective read from another machine: its tasks' cards told()
    here. That machine's code cut a card's input at 4,000."""
    for t in got.get("tasks") or []:
        if isinstance(t, dict) and isinstance(t.get("cards"), list):
            t["cards"] = [told(c, 4000) if isinstance(c, dict) else c for c in t["cards"]]
            first = t["cards"][0] if t["cards"] else None
            if isinstance(first, dict) and first.get("unclear") and str(t.get("label") or "").startswith("wants to run "):
                t["label"] = wants(first)
    for it in got.get("items") or []:
        embed = it.get("embed") if isinstance(it, dict) else None
        card = embed.get("card") if isinstance(embed, dict) else None
        if isinstance(card, dict):
            # An item's card has no id of its own; its ref does.
            embed["card"] = told({"request_id": (it.get("ref") or {}).get("request_id"), **card}, 4000)
    return got


def public(entry: dict) -> dict:
    """A pending card as a client may have it."""
    return {k: v for k, v in entry.items() if k not in _PRIVATE}
