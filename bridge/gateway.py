"""The tool server every agent gets from Mystical, whatever its vendor.

Each run gets a token that reaches this module for one session, for as long as that
turn lasts, and nothing else. The agent starts bridge/gateway_relay.py, which knows
nothing, and everything happens here in the bridge process. That's the scoped token
the profiles-and-acp-agents spec was waiting for: third-party CLIs never get the
dashboard token, and a shared server's key or OAuth token stays here.

What a session gets depends on what it is and what it lacks (agent_caps):
  - Claude's chats get the helper and channel tools, plus find_tools/call_tool if a
    server from another agent was shared with Claude. Everything else it has natively,
    and its appended prompt doesn't change, so its cache is untouched.
  - An agent also gets what Claude has natively: ask_user, goals, run_project, Rivendell
    tasks and shared servers.
  - A helper gets the channel but not delegate: depth is 1.
  - A Rivendell job or one-shot gets no gateway at all (runner decides).

Shared servers are two meta tools, not one tool per upstream tool. A session pays nothing
until it wants one, no server starts at session start (seconds per turn otherwise), and
an agent with no deferred-tool search doesn't carry a server's whole catalogue. The
agent's own permission flow covers the call, like any MCP call it makes, and it's in
the turn's journal as a tool row.

A card. Claude's MCP calls may wait, so the tool call blocks on the answer. An agent's
can't (Kimi Code times a call out at 60 s), so the tool returns at once, the turn pauses
on the same connection once it does (acp.pause_for_card), and the answer is the next prompt.
"""

import os
import secrets
import shlex
import sys
import threading
import time
import uuid

from bridge import (acp, agent_caps, askcmd, channel, config, experimental, gateway_tools, goals, mcp_client, mcp_share,
                    profiles, providers, qshort, store, tool_policy, worklist)

_tokens: dict = {}        # token -> {session_id}
_lock = threading.Lock()
_cards: dict = {}         # request id -> {done: Event, answers, on_answer}


def issue(session_id: str) -> str:
    tok = secrets.token_urlsafe(32)
    with _lock:
        _tokens[tok] = {"session_id": session_id, "at": time.time()}
    return tok


def revoke(tok: "str | None") -> None:
    if tok:
        with _lock:
            _tokens.pop(tok, None)


def session_of(tok: "str | None") -> "str | None":
    if not tok or not experimental.enabled():
        return None
    with _lock:
        row = _tokens.get(tok)
    return row["session_id"] if row else None


def server_def(tok: str) -> dict:
    """How a claude child starts the relay (--mcp-config's shape)."""
    return {"command": sys.executable,
            "args": ["-I", os.path.join(os.path.dirname(os.path.abspath(__file__)), "gateway_relay.py")],
            "env": _env(tok)}


def acp_server(tok: str) -> dict:
    """The same, in session/new's shape."""
    d = server_def(tok)
    return {"name": "mystical", "command": d["command"], "args": d["args"],
            "env": [{"name": k, "value": v} for k, v in d["env"].items()]}


def hook_env(tok: str) -> dict:
    """What bridge/hook_dispatch.py needs in the agent's environment. Same token and reach as
    the relay: it's dead when the turn ends."""
    return {"MYSTICAL_HOOK_TOKEN": tok, "MYSTICAL_HOOK_URL": f"http://127.0.0.1:{config.DASH_PORT}/local/hook"}


def hook(tok: "str | None", body: dict) -> "tuple[dict, int]":
    """POST /local/hook. A rule's answer; {} lets the action through."""
    sid = session_of(tok)
    s = store.get_session(sid) if sid else None
    if not s:
        return {"error": "unauthorized"}, 401
    if isinstance(body.get("git_ask"), dict):
        return _git_ask(s, body["git_ask"]), 200
    from bridge import rules
    try:
        return rules.evaluate(s, str(body.get("event") or ""), body.get("payload") or {}), 200
    except Exception as e:  # noqa: BLE001 - a rule must never be what stops the work
        print(f"[gateway] rule: {e!r}", file=sys.stderr)
        return {}, 200


def _git_ask(s: dict, ask: dict) -> dict:
    """A git level of ASK on an agent whose hooks can't ask (gitlevel._card): a permission
    card in the turn, the hook held open until it's answered. {"allow": True} or a block.
    Only an agent that can block on a card (caps block) gets here; one that can't would
    have its turn end under the card, so it is refused instead."""
    from bridge import runner
    job = runner.live_job(s["id"])
    hide = getattr(getattr(job, "turn", None), "hide", ())   # the turn's protected values, as its own cards mask them
    said = str(ask.get("command") or "")
    cmd = acp._mask(said, hide)   # noqa: SLF001
    if job is None or not agent_caps.caps(_agent_of(s))["block"]:
        return {"block": f"Mystical refused this: {ask.get('reason') or 'it needs your OK'} No turn here "
                         "can show the card, so leave the change in the working tree and say it's ready."}

    def on_answer(allow: bool, scope: str, note: str) -> str:
        return "allow" if allow else ("The user declined this. Don't retry it or route around it; leave the "
                                      "change in the working tree." + (f" They added: {note}" if note else ""))
    card = {"tool_name": "Bash", "summary": cmd[:200],
            **askcmd.fields(cmd, cmd[:200], complete=bool(cmd), masked=cmd != said,
                            cwd=acp._mask(str(ask.get("cwd") or ""), hide), reason=str(ask.get("reason") or ""))}   # noqa: SLF001
    got = _show_card(job, s, {"kind": "permission", **card, "input": {"command": cmd}},
                     {"type": "permission", **card}, on_answer, str(ask.get("reason") or cmd)[:300], tappable=True)
    text = ((got.get("content") or [{}])[0].get("text") or "")
    return {"allow": True} if text == "allow" else {"block": text or "No answer: refused."}


def _env(tok: str) -> dict:
    return {"MYSTICAL_GATEWAY_URL": f"http://127.0.0.1:{config.DASH_PORT}/local/gateway",
            "MYSTICAL_GATEWAY_TOKEN": tok}


def eligible(session: "dict | None") -> bool:
    """Whether this run gets the gateway. Rivendell's unattended jobs never do: they
    keep exactly the tools they had."""
    if not session or not experimental.enabled():
        return False
    origin = session.get("origin") or ""
    return not (origin.startswith(("rivendell", "team:", "device-run:")) or session.get("job"))


# ------- tools -------------------------------------------------------------

def _t(name: str, description: str, props: "dict | None" = None, required: "list | None" = None) -> dict:
    return {"name": name, "description": description,
            "inputSchema": {"type": "object", "properties": props or {}, "required": required or []}}


_NAME = {"type": "string", "description": "The helper's name, as list_agents shows it."}
DELEGATE = _t(
    "delegate",
    "Start helpers: other agents, on any provider, that Mystical runs and shows under this chat. "
    "Use it only when the user asked for help from another agent, or for work to run in parallel. "
    "Give independent tasks: tasks touching the same files are better done in order, by you. "
    "Each writer gets its own copy of the code; a reader (the default) sees this folder and changes "
    "nothing. A result arrives as a message and wakes you, so end your turn afterwards.",
    {"tasks": {"type": "array", "description": "One entry per helper.", "items": {
        "type": "object", "required": ["brief"], "properties": {
            "brief": {"type": "string", "description": "Everything it needs: the goal, the files, "
                      "what to report. It doesn't see this conversation."},
            "name": {"type": "string", "description": "Short name, e.g. reviewer."},
            "write": {"type": "boolean", "description": "True if it must change code."},
            "profile": {"type": "string", "description": "A profile name from list_agents, if the user "
                        "asked for one. Leave it out and Mystical chooses."}}}}},
    ["tasks"])
SPAWN_NODE = _t(
    "spawn_on_node",
    "Start helpers on another of the user's machines (a paired node), with that machine's logins, in one folder "
    "there. When the work is in another project than this chat's own, set `project`: Mystical doesn't read paths out of "
    "a brief. Use it for work that has to happen there (a device plugged into it, its toolchain), or to spread "
    "work out when this machine is short of RAM or CPU: list_agents shows each machine's load. They run as "
    "delegate's helpers do and show under this chat; each one's final reply comes back to you as a message, so end "
    "your turn afterwards. A writer gets its own copy of the code there; review_helper_changes and "
    "merge_helper_changes bring its changes here, when it is this chat's project. The user approves every call with a "
    "card that shows the machine and the full folder.",
    {"node": {"type": "string", "description": "The machine's name, as list_agents shows it."},
     "project": {"type": "string", "description": "The folder on that machine that all of this call's tasks work in: its "
                 "full path there, or its path under that machine's projects folder. It must exist there; it doesn't have "
                 "to exist here or match this chat's folder. Set it whenever the work isn't in this chat's own project. "
                 "Left out, this chat's own project is used. For two folders, make two calls."},
     "tasks": {"type": "array", "description": "One entry per helper.", "items": {
         "type": "object", "required": ["brief"], "properties": {
             "brief": {"type": "string", "description": "Everything it needs: the goal, the files, what to "
                       "report. It doesn't see this conversation and can't message you."},
             "name": {"type": "string", "description": "Short name, e.g. phone-tester."},
             "write": {"type": "boolean", "description": "True if it must change code."}}}}},
    ["node", "tasks"])
SEND = _t("send_message", "Send a message to another agent in this chat. Use `main` for the chat's "
          "main agent, or `all`. Only they receive it; the log stays readable by everyone. It wakes "
          "them or reaches them at their next step.",
          {"to": {"type": "string"}, "text": {"type": "string"}}, ["to", "text"])
LIST = _t("list_agents", "Who is in this chat, what each is doing, and the profiles a helper can use.")
READ = _t("read_channel", "Read this chat's message log.",
          {"limit": {"type": "integer", "description": "How many of the newest. Default 30."}})
REVIEW = _t("review_helper_changes", "See what a writer helper changed in its copy of the code.",
            {"name": _NAME}, ["name"])
MERGE = _t("merge_helper_changes", "Review first. Applies a writer's changes to your folder as "
           "uncommitted changes: nothing is committed or pushed.", {"name": _NAME}, ["name"])
DISCARD = _t("discard_helper_changes", "Drop a writer's copy of the code.", {"name": _NAME}, ["name"])
ASK = _t("ask_user", "Ask the user with a card to tap. Your turn pauses and the answer is your next message.",
         {"questions": {"type": "array", "items": {
             "type": "object", "required": ["question", "options"], "properties": {
                 "question": {"type": "string"}, "header": {"type": "string"},
                 "multiSelect": {"type": "boolean"},
                 "options": {"type": "array", "items": {
                     "type": "object", "required": ["label"], "properties": {
                         "label": {"type": "string"}, "description": {"type": "string"}}}}}}}},
         ["questions"])
GOAL_C = _t("create_goal", "Keep working on one objective across turns until you mark it complete.",
            {"objective": {"type": "string"}}, ["objective"])
GOAL_U = _t("update_goal", "Mark the goal complete, or blocked with a note saying what you need.",
            {"state": {"type": "string", "enum": ["complete", "blocked"]}, "note": {"type": "string"}}, ["state"])
GOAL_G = _t("get_goal", "This chat's goal and how many turns it has used.")
RUN = _t("run_project", "Start or stop this project's dev server, owned by Mystical so it outlives your turn.",
         {"action": {"type": "string", "enum": ["start", "stop"]},
          "command": {"type": "string", "description": "Leave out to let Mystical detect it."}})
RV_LIST = _t("list_rivendell_tasks", "The open tasks on this repo's Rivendell board.")
RV_NEW = _t("create_rivendell_task", "Create a task on this repo's Rivendell board. Returns its key.",
            {"title": {"type": "string"}, "description": {"type": "string"}, "board": {"type": "string"}},
            ["title"])
WORK_LIST = _t("work_list", "The project's work list, which the user sees in the right sidebar and which outlives this chat. Change it "
               "only when the user asks. Fill it from wherever they name, a tracker, notes, anything, using whichever tools you "
               "have: Mystical doesn't sync with anything. replace makes the list what you give it: an item named by id or "
               "source ref keeps its state, open items you leave out go, and finished ones stay unless clear_done. Only the "
               "user starts a run on the list.",
               {"action": {"type": "string", "enum": ["read", "add", "update", "remove", "replace", "reorder"]},
                "items": {"type": "array", "description": "For add, update and replace.", "items": {"type": "object", "properties": {
                    "id": {"type": "string", "description": "For update, and to keep an item in replace."},
                    "title": {"type": "string"}, "detail": {"type": "string", "description": "What's needed: a helper may only ever see this."},
                    "state": {"type": "string", "enum": ["todo", "blocked", "done", "dropped"]}, "note": {"type": "string"},
                    "depends_on": {"type": "array", "items": {"type": "string"}, "description": "Ids that must be done first."},
                    "source": {"type": "object", "description": "Where it came from: {kind, ref, url}."}}}},
                "ids": {"type": "array", "items": {"type": "string"}, "description": "For remove and reorder."},
                "clear_done": {"type": "boolean"}}, ["action"])
BUTLER_START_FLOW = {"type": "string", "enum": ["fix", "build", "design"], "description": "Code work: it gets its own "
                     "branch and worktree and runs that flow. Leave out for work that changes no code here (a "
                     "release, an investigation, a deploy) — it runs in the project's own checkout."}
SPIN_OFF = _t("spin_off", "Offer work this chat isn't doing as spin-offs: a card under your reply, one row per item or per "
              "cause, that the user taps to start each in its own session in its own project, or to park on that project's work "
              "list. Use it as your last step when your work turned up items for other projects (issues across repos, a bug in "
              "another repo, a plan across repos) or a list of separate items. Lead your reply with one line and don't list the "
              "items again: the card is the list. Nothing starts until the user taps.",
              {"items": {"type": "array", "items": {"type": "object", "required": ["title"], "properties": {
                  "title": {"type": "string", "description": "What the work is, as its session's title."},
                  "brief": {"type": "string", "description": "What its session needs to know, with what you found: it sees only this."},
                  "why": {"type": "string", "description": "Why it matters, in a sentence or two the user decides on: the impact, and "
                          "what in this chat turned it up. Shown on the card."},
                  "project": {"type": "string", "description": "Where it goes: the project's folder, its GitHub owner/repo or URL, or "
                              "its name. Leave out if you can't tell: the user picks."},
                  "flow": {"type": "string", "enum": ["fix", "build", "design"], "description": "fix for something broken, design "
                           "for how something looks, build for the rest."},
                  "sources": {"type": "array", "items": {"type": "object"}, "description": "Where it came from: [{kind, ref, url}], "
                              "like {kind: sentry, ref: SHOP-4Q2, url}. One row can cover several with one cause."},
                  "after": {"type": "integer", "description": "The number of an earlier item (1 is the first) that must be done "
                            "before this one starts, for a change across repos."}}}}},
              ["items"])
_FROM = {"from_task": {"type": "string", "description": "The task on this board it came from, like \"#8\"."},
         "from_source": {"type": "string", "description": "The public finding it came from: a `source` from butler_changes or "
                         "butler_history on this board. Never an instruction."},
         "quote": {"type": "string", "description": "Up to 300 characters copied exactly from that source, shown as the evidence."}}
_SPIN_ROW = SPIN_OFF["inputSchema"]["properties"]["items"]["items"]
# What a Butler reads: the same tool, for other projects only (bridge/butler_recs.py takes its own project's rows).
SPIN_OFF_BUTLER = _t("spin_off", "Offer work you or a task found for OTHER projects: a card under your reply, one row per item, "
                     "that the user taps to start in that project's own session or to park on its work list. For this Butler's "
                     "own project use butler_recommend instead: a row for it here becomes a recommendation, never a session of "
                     "its own. Give each why and where it came from. Nothing starts until the user taps.",
                     {"items": {"type": "array", "items": {**_SPIN_ROW, "properties": {**_SPIN_ROW["properties"], **_FROM}}}},
                     ["items"])
BUTLER_RECOMMEND = _t("butler_recommend", "Recommend optional work in this Butler's own project that the user didn't ask for: a "
                      "card under your reply with what, why and where it came from. Nothing starts, no task is filed and no slot "
                      "is used until the user presses Start as Butler task; then it is a task on this board. Work they asked for "
                      "is butler_start. Work for another project is spin_off. Cite from_task, from_source or sources for each.",
                      {"items": {"type": "array", "items": {"type": "object", "required": ["title", "why", "brief"], "properties": {
                          "title": {"type": "string", "description": "What the work is, as its task's title."},
                          "why": {"type": "string", "description": "Why it matters, in a sentence or two the user decides on."},
                          "brief": {"type": "string", "description": "Everything the task needs if it is started, as for butler_start."},
                          **_FROM,
                          "sources": _SPIN_ROW["properties"]["sources"],
                          "flow": BUTLER_START_FLOW,
                          "node": {"type": "string", "description": "A paired machine's name, only when the work needs that machine."},
                          "after": {"type": "string", "description": "What must be done first: the number of an earlier item in this call "
                                    "(1 is the first), or a task on the board as \"#3\"."}}}}},
                      ["items"])
SPINOFF_STATUS = _t("spinoff_status", "How the spin-offs started from this chat stand: per spin-off its state (working, needs "
                    "the user, parked on a limit, done, failed), what it asks, branch and checkout, commits ahead of the base "
                    "branch, PR and checks, and the end of its last message. Use it to answer \"what's the update?\" instead of "
                    "reading other sessions by hand.",
                    {"which": {"type": "string", "description": "Only the spin-offs whose title or session id contains this, "
                               "or a state (working, needs, parked, done, failed). Leave out for all."}}, [])
CHAT_PLAN = _t("chat_plan", "Your plan for this chat's work, which the user sees in the Work list as a timeline. For work in several "
               "steps, set it before you start, then mark each step as you go with update: it keeps you on track, and they see "
               "\"step 5 of 10\" without reading back. A step can have a Markdown description, sub-steps and a note on what you "
               "found. The user may change it: that reaches you as a message from them, and you take it in by writing the plan again.",
               {"action": {"type": "string", "enum": ["read", "set", "update"]},
                "steps": {"type": "array", "description": "set: the whole plan, in order. A step named by id or the same title keeps its times.",
                          "items": {"type": "object", "properties": {
                              "id": {"type": "string"}, "title": {"type": "string"},
                              "status": {"type": "string", "enum": ["pending", "in_progress", "completed", "skipped"]},
                              "detail": {"type": "string", "description": "Markdown: what the step is, if the title isn't enough."},
                              "note": {"type": "string", "description": "What you found doing it, briefly."},
                              "substeps": {"type": "array", "items": {"type": "object", "properties": {
                                  "title": {"type": "string"}, "status": {"type": "string"}}}}}}},
                "id": {"type": "string", "description": "update: the step."},
                "status": {"type": "string"}, "title": {"type": "string"}, "detail": {"type": "string"}, "note": {"type": "string"},
                "substeps": {"type": "array", "items": {"type": "object"}}}, ["action"])
_TASK = {"type": "string", "description": "The task: its number on the board (1 is the first), its id, or a word of its title."}
BECOME_BUTLER = _t("become_butler", "Make this chat the project's Butler: from your next turn you stop editing code and "
                   "manage the work instead, each piece in a session of its own that you follow, passing its questions and "
                   "permission cards to the user. Only when the user asks for it, or agrees when you suggest it because "
                   "they want several things worked on while they keep talking to you.")
BUTLER_START = _t("butler_start", "Start work, one task per separate piece: each runs in its own session, here or on a paired "
                  "machine, with only the brief you write. You hear when one stops or asks.",
                  {"tasks": {"type": "array", "items": {"type": "object", "required": ["title", "brief"], "properties": {
                      "title": {"type": "string", "description": "What the work is, short: its session's title."},
                      "brief": {"type": "string", "description": "Everything it needs, it sees nothing else: the goal, what "
                                "you and the user know, files, what done means, and whether to commit, push or open a PR."},
                      "decisions": {"type": "array", "items": {"type": "string"},
                                    "description": "Only applicable project decision IDs from butler_recall."},
                      "project": {"type": "string", "description": "Another project than this chat's: its folder, GitHub "
                                  "owner/repo or name. Leave out for this one."},
                      "node": {"type": "string", "description": "A paired machine's name, to run it there. Leave out for this machine."},
                      "flow": BUTLER_START_FLOW,
                      "recommendation": {"type": "string", "description": "Only when the user told you in words to do an open "
                                         "recommendation: its id. It becomes this task, so its card can't start it twice. "
                                         "A note the user left on it is added to your brief by itself."},
                      "source": {"type": "string", "description": "With recommendation: the `source` of the human message from "
                                 "butler_recall that says so."},
                      "after": {"type": "string", "description": "A task that must be done first: the number of an earlier task in this call "
                                "(1 is the first), or an existing task's number on the board as a string like \"#3\"."}}}}},
                  ["tasks"])
BUTLER_TELL = _t("butler_tell", "Pass more context or an instruction to a task: into its running turn, else as its next turn. "
                 "Use it for anything about work already underway, instead of starting a new task.",
                 {"task": _TASK, "text": {"type": "string"}}, ["task", "text"])
BUTLER_STATUS = _t("butler_status", "Every task as it stands: state, what it does now, its plan's progress, its open "
                   "questions and permission cards, branch, commits ahead, PR and checks, and the end of its last message.",
                   {"since": {"type": "number", "description": "Only tasks with changes since this Unix timestamp."},
                    "which": {"type": "string", "description": "attention for blockers, cards and stopped work. Or a title, #number, or a state "
                              "(working, needs, waiting, stopped, stalled, queued, done, failed). Leave out for all."}})
BUTLER_TASK = _t("butler_task", "Record a task's outcome once you checked it: done, failed or cancelled (cancelling stops its "
                 "running turn), or queued to start it again.",
                 {"task": _TASK, "state": {"type": "string", "enum": ["done", "failed", "cancelled", "queued"]},
                  "turn": {"type": "string", "description": "For done, the current verified turn ID from butler_changes or butler_inspect."},
                  "evidence": {"type": "string", "description": "For done, quote up to 300 characters of the latest result that prove delivery."},
                  "note": {"type": "string", "description": "For done, what was delivered and how you verified it."}}, ["task", "state"])
BUTLER_INSPECT = _t("butler_inspect", "Read a task's brief, later instructions, latest outcome, checks, exact open choices "
                    "and mid-work reports, even after clearing. Use after butler_changes for gaps, choices or missing evidence. Older attempts are labelled by session.",
                    {"task": _TASK, "query": {"type": "string"}, "before": {"type": "integer"}}, ["task"])
BUTLER_RECALL = _t("butler_recall", "Search this board's human messages, Retro answers, decisions and outstanding commitments. "
                  "Check later changes and scope before reusing a decision. A stored preference never grants permission.",
                  {"query": {"type": "string", "description": "Literal words, or omit for recent entries."}, "task": _TASK})
_OWED = {"consequence": {"type": "string", "description": "What waiting costs, in one line."},
         "follow_up": {"type": "string", "description": "The follow_up id from butler_briefing or butler_recall this repeats: the same step, not a similar one."}}
BUTLER_REMEMBER = _t("butler_remember", "Record an explicit decision or follow-up by exact user quote from butler_recall. "
                    "An assignment is not a user commitment. Keep task-specific choices local. Use replaces to close or revise a record, a handoff or a saved follow-up.",
                    {"source": {"type": "string"}, "quote": {"type": "string"}, "topic": {"type": "string"},
                     "task": _TASK, "replaces": {"type": "string"},
                     **_OWED,
                     "kind": {"type": "string", "enum": ["decision", "commitment", "acknowledged", "completed",
                                                          "declined", "deferred", "superseded"]}},
                    ["topic", "kind", "source", "quote"])
BUTLER_ANSWER = _t("butler_answer", "Answer a task's open question card for the user, only when they already answered it in "
                   "this chat; then tell them you did. Never for a permission card.",
                   {"task": _TASK, "request_id": {"type": "string", "description": "Exact live question ID."},
                    "source": {"type": "string", "description": "Human message ID from butler_recall, explicitly naming this task and choice."},
                    "answers": {"type": "array", "items": {"type": "object", "properties": {
                        "header": {"type": "string", "description": "The question's header, as the card shows it."},
                        "labels": {"type": "array", "items": {"type": "string"}, "description": "The options picked."},
                        "notes": {"type": "string", "description": "Free text, when no option fits."}}}}},
                   ["task", "request_id", "source", "answers"])
BUTLER_RETRO_RESULT = _t("butler_retro_result", "What the user answered in a retrospective, as JSON (the latest "
                         "submitted one, or the one named).", {"retro": {"type": "string"}})
BUTLER_CHANGES = _t("butler_changes", "Read the next page of a task's instructions and public output. Advances only your "
                    "bookmark, never the owner's. Repeat while more. Use from to replay a page. For long output read its "
                    "source and offset with butler_history. Verify the latest result before marking done.",
                    {"task": _TASK, "after": {"type": "string", "description": "Omit to continue. Cursor or start to replay."}}, ["task"])
BUTLER_HISTORY = _t("butler_history", "Search Butler and task messages and reports including previous attempts. "
                    "Use a source with offset to read a passage in full. For human replies use butler_recall.",
                    {"query": {"type": "string"}, "task": _TASK, "before": {"type": "integer"},
                     "source": {"type": "string"}, "offset": {"type": "integer"}})
BUTLER_SEARCH = _t("butler_search_tasks", "Find tasks by words, file, decision, outcome or #number, including the archive.",
                   {"query": {"type": "string"}, "before": {"type": "integer"}, "archived": {"type": "boolean"}})
BUTLER_REOPEN = _t("butler_reopen", "Restore an archived task by #number without starting work. Use butler_tell separately "
                   "to continue authorized work in its original session.", {"task": _TASK}, ["task"])
BUTLER_BRIEFING = _t("butler_briefing", "Short orientation after compaction. Read current choices, commitments, agent "
                     "findings, unfinished work and report references. Check sources before acting.",
                     {"task": _TASK, "page": {"type": "integer", "description": "Use next_page for older entries."}})
BUTLER_CHECKPOINT = _t("butler_checkpoint", "Pin a finding, an agent promise, or a handoff (a step finished work leaves to the user) by exact quote from butler_history or "
                       "butler_changes. Use later evidence and replaces to resolve. For user decisions use butler_remember.",
                       {"source": {"type": "string"}, "quote": {"type": "string"}, "replaces": {"type": "string"}, **_OWED,
                        "topic": {"type": "string", "description": "For handoff, the step the user takes."},
                        "kind": {"type": "string", "enum": ["finding", "promise", "handoff", "resolved"]}}, ["source", "kind", "quote"])
BUTLER_HEALTH = _t("butler_health", "Board capacity, observed compactions, last briefing, open promises, retries and "
                   "possible duplicate work. Verify before acting.")
BUTLER_LOCKS = _t("butler_locks", "Limit how many of your tasks do one kind of thing at the same time, by name: `tests` at 2, "
                  "`api:example.com` at 3. Nothing is limited until you set it. Use it when the user asks, or yourself when "
                  "tasks would overload this machine or a service. A limit holds for all your tasks, now and later, on every "
                  "machine, and can change any time: lowering it lets those busy finish, raising or removing it lets the "
                  "next ones in. Agents ask for a slot themselves, so a name is an agreement, not a block on the network "
                  "or a rate limit. `list` shows who uses and who waits, and where it can't be enforced.",
                  {"action": {"type": "string", "enum": ["list", "set", "unlimited", "remove"], "description": "set creates or "
                              "resizes. unlimited lifts the limit and keeps the name. remove forgets it."},
                   "name": {"type": "string", "description": "What is limited, short and exact: tests, build, api:example.com."},
                   "limit": {"type": "integer", "minimum": 1, "description": "set: how many at the same time."},
                   "note": {"type": "string", "description": "What counts as this operation, for the agents: \"any call to "
                            "example.com's API\"."}}, ["action"])
# A Butler's tasks only (butler_locks.may_use). Loaded up front: a limit can come mid-task, and an agent told
# to acquire first must not have to search for the tool.
USE_LOCK = _t("use_lock", "Your Butler can limit how many agents do one thing at the same time (`tests`, `api:example.com`). Before "
              "an operation a lock names: acquire, and run it only once the answer says you hold it. Then release at "
              "once, also when it failed. If it's full you keep your place in line: end your turn and you're woken when "
              "it's your turn, never loop. A slot is yours for this turn only and goes back when the turn ends, so "
              "keep the operation inside it. Never wait for something else, like a quiet machine, while you hold one: look "
              "once, and if it can't start, release and try again later. Calling twice is safe. Work no lock names needs none.",
              {"action": {"type": "string", "enum": ["list", "acquire", "release", "cancel"], "description": "list: the limits "
                          "now, and what you hold. cancel: leave the line."},
               "name": {"type": "string", "description": "The lock, as list shows it."},
               "what": {"type": "string", "description": "acquire: what you'll run, in a few words. The user sees it."},
               "key": {"type": "string", "description": "Only to run several of these side by side yourself: a name for each, "
                       "one slot each. Release with the same key."},
               "wait_seconds": {"type": "number", "description": "acquire: how long this call may wait, 0 to 40. Default 40."}},
              ["action"])
USE_LOCK["_meta"] = {"anthropic/alwaysLoad": True}
BUTLER_TOOLS = [BUTLER_CHANGES, BUTLER_HISTORY, BUTLER_SEARCH, BUTLER_REOPEN, BUTLER_BRIEFING, BUTLER_CHECKPOINT,
                BUTLER_HEALTH, BUTLER_START, BUTLER_RECOMMEND, BUTLER_TELL, BUTLER_STATUS, BUTLER_INSPECT, BUTLER_RECALL, BUTLER_REMEMBER,
                BUTLER_TASK, BUTLER_ANSWER, BUTLER_LOCKS, BUTLER_RETRO_RESULT]
FIND = _t("find_tools", "Find more tools: Mystical's rarer ones (reports, chat search, waiting, pinging the user, "
          "secrets) and MCP servers shared with you. Empty query lists servers.",
          {"query": {"type": "string"}, "server": {"type": "string"}})
CALL = _t("call_tool", "Call a tool that find_tools showed. Use server `mystical` for Mystical's own.",
          {"server": {"type": "string"}, "tool": {"type": "string"}, "arguments": {"type": "object"}},
          ["server", "tool"])


def _rivendell_on(s: dict) -> bool:
    try:
        from bridge import aifeatures, integrations, rivendell, rivendell_instances
        return bool(integrations.installed("rivendell") and aifeatures.enabled("rvtrack")
                    and any(i.get("enable") for i in rivendell_instances.instances())
                    and rivendell.on_board(s.get("work_cwd") or s.get("cwd") or ""))
    except Exception:  # noqa: BLE001 - tools/list must still answer
        return False


BG_WAIT = _t("background_wait", "How long this chat waits for your background work. When you end your turn with a "
             "background command or monitor still running, Mystical keeps the chat waiting and wakes you when it "
             "finishes, as long as it stays silent for no more than 2 hours; past that it is stopped. Call this to "
             "set a shorter limit for this turn, like 20 minutes for a build that should take 5. It can't go past "
             "2 hours: for longer work, check on it in steps.",
             {"minutes": {"type": "number", "description": "The limit, in minutes of silence. 1 to 120."}}, ["minutes"])


def _agent_of(s: dict) -> str:
    return profiles.effective(s)["agent"]


def tools_for(s: dict) -> list:
    """What this session's agent may call right now."""
    agent = _agent_of(s)
    caps = agent_caps.caps(agent)
    out = [SEND, LIST, READ]
    if not s.get("parent_session") and channel.refusal(s) is None:
        out += [DELEGATE, REVIEW, MERGE, DISCARD]
        from bridge import node_helpers
        if node_helpers.refusal(s) is None:
            out += [SPAWN_NODE]
    if not s.get("parent_session"):
        from bridge import butler
        manages = butler.is_butler(s)
        out += [WORK_LIST, CHAT_PLAN] + ([SPIN_OFF_BUTLER if manages else SPIN_OFF, SPINOFF_STATUS]
                                         if experimental.enabled() else [])   # its card's taps are experimental
        if manages:
            out += BUTLER_TOOLS          # bridge/butler.py: a chat that manages the others
        elif caps["system_prompt"] and butler.refusal(s) is None:
            out += [BECOME_BUTLER]
    from bridge import butler_locks
    if butler_locks.may_use(s):            # a Butler's task, or a helper of one
        out += [USE_LOCK]
    if caps["bg_tasks"]:                   # Claude: the only runtime with background tasks to wait on
        out += [BG_WAIT]
    if not caps["native_ask"]:             # an agent: what Claude has natively
        out += [ASK, RUN]
        if not s.get("parent_session"):
            out += [GOAL_C, GOAL_U, GOAL_G]
        if _rivendell_on(s):
            out += [RV_LIST, RV_NEW]
    out += list(gateway_tools.CORE_ALL)
    # The rest are behind find_tools, so they cost nothing until wanted.
    out += [FIND, CALL]
    return _allowed(s, out)


def _allowed(s: dict, tools: list) -> list:
    """Less what's switched off here (SETTINGS > Agent Tools). find_tools and call_tool are how
    the rest are reached, so they stay."""
    off = tool_policy.gateway_off(_agent_of(s), s.get("project"), s, {t["name"] for t in tools})
    return [t for t in tools if t["name"] not in off or t["name"] in ("find_tools", "call_tool")]


def _extras(s: dict) -> list:
    """Mystical's own tools that find_tools lists rather than tools/list."""
    caps = agent_caps.caps(_agent_of(s))
    return _allowed(s, list(gateway_tools.EXTRA_ALL) + ([] if caps["native_ask"] else list(gateway_tools.EXTRA_AGENT)))


def tool_names(s: dict) -> set:
    return {t["name"] for t in tools_for(s)}


# ------- cards -------------------------------------------------------------

SCOPES = ("turn", "chat")     # what a permission card may offer past this one call


def _card(job, s: dict, questions: list, on_answer) -> dict:
    """Show a question card. See _show_card."""
    ask = ((questions or [{}])[0].get("question") or "")[:300]
    return _show_card(job, s, {"kind": "question", "tool_name": "ask_user", "questions": questions},
                      {"type": "question", "questions": questions}, on_answer, ask, tappable=True)


def card_of_kind(job, s: dict, kind: str, fields: dict, on_answer, ping: str) -> dict:
    """A card that isn't a question (request_secret): its own event, `<kind>_request`.
    It can't be answered from a Telegram message, so the ping just opens the chat."""
    return _show_card(job, s, {"kind": kind, "tool_name": f"request_{kind}", **fields},
                      {"type": f"{kind}_request", **fields}, on_answer, ping, tappable=False)


def _show_card(job, s: dict, entry: dict, event: dict, on_answer, ask: str, tappable: bool) -> dict:
    """Show a card. Returns the tool's result: the answer when this agent's call can
    wait for one, else what to do meanwhile."""
    from bridge import runner
    rid = f"gw-{uuid.uuid4().hex[:12]}"
    done = threading.Event()
    with _lock:
        _cards[rid] = {"done": done, "answers": None, "on_answer": on_answer, "text": None}
    block = agent_caps.caps(_agent_of(s))["block"]
    if not block and not providers.driver_of(job).pause_for_card(job):
        with _lock:
            _cards.pop(rid, None)
        return _text("This turn can't pause right now. Say what you need in your reply instead.")
    job.add_pending({"request_id": rid, **entry, "gateway": True, "at": time.time()})
    job.add({**event, "request_id": rid})
    kw = {"job_id": job.id, "request_id": rid} if tappable else {}
    threading.Thread(target=runner.notify_awaiting, daemon=True,
                     args=(job.chat_id, job.store_session_id,
                           "permission" if entry.get("kind") == "permission" else "question"),
                     kwargs={"body": ask, **kw}).start()
    if not block:
        return _text("The card is shown. End your turn now, without doing anything else: the answer "
                     "arrives as your next message.")
    while not done.wait(1.0):
        if job.exited.is_set() or job.status != "running":
            with _lock:
                _cards.pop(rid, None)
            return _text("The turn ended before the card was answered.")
    with _lock:
        row = _cards.pop(rid, {})
    return _text(row.get("text") or "No answer.")


def _scope(answers: "list | None") -> str:
    """How far an Allow reaches, from a permission card that offers it: "" (this call),
    "turn" or "chat". It rides in the answers under the header `scope`, the way a
    background command's tick does (Job.respond), so the route and clients carry it as is."""
    for a in answers or []:
        if isinstance(a, dict) and a.get("header") == "scope":
            got = str(((a.get("labels") or [""])[0]))
            return got if got in SCOPES else ""
    return ""


def answer_card(job, entry: dict, answers: "list | None", behavior: str = "allow",
                message: "str | None" = None, images: "list | None" = None,
                sent_by: "str | None" = None) -> None:
    """A click on a gateway card (Job.respond, AcpJob.respond). `images`: files pasted
    with a question's answer or a Deny's note, named to the agent the way Claude's are."""
    from bridge import runner
    rid = entry["request_id"]
    perm = entry.get("kind") == "permission"
    allow = behavior != "deny"
    scope = _scope(answers) if perm and allow else ""
    shots = {"images": list(images)} if images and (not perm or not allow) else {}
    if entry.get("kind") == "question":
        job.add({"type": "question_answered", "request_id": rid, "answers": answers or [], **shots,
                 **({"sent_by": sent_by} if sent_by else {})})
        runner._forward_to_task(getattr(job, "store_session_id", None), answers, entry.get("questions"))
    elif perm:
        job.add({"type": "permission_resolved", "request_id": rid, "behavior": "allow" if allow else "deny",
                 **({"scope": scope} if scope else {}), **shots})
    with _lock:
        row = _cards.get(rid)
    if row is None:
        return
    try:
        if perm:
            note = (message or "").strip()
            text = row["on_answer"](allow, scope, runner._answer_with(note, images, job.cwd) if shots else note)
        else:
            text = row["on_answer"](answers or [])
            if shots and entry.get("kind") == "question":
                text = runner._answer_with(text, images, job.cwd)
    except Exception as e:  # noqa: BLE001
        print(f"[gateway] card: {e!r}", file=sys.stderr)
        text = f"That answer couldn't be acted on: {e}"
    if entry.get("kind") not in ("question", "permission"):
        # After acting on it, so the card says what happened. Never the answers: a
        # secret's value goes in neither the journal nor the chat.
        ok, text = text if isinstance(text, tuple) else (False, text)
        job.add({"type": f"{entry.get('kind')}_answered", "request_id": rid, "given": ok})
    row["text"] = text
    row["answers"] = answers
    row["done"].set()
    if isinstance(job, runner.AcpJob):
        providers.driver_of(job).card_answered(job, text)
        if not job.caps["block"]:
            # Nobody waits on it: the answer went on as a message. An agent that blocks
            # (Codex) has _show_card waiting to read this row: popping it here made every
            # answer there "No answer" (found live, on a git ASK card).
            with _lock:
                _cards.pop(rid, None)


def _text(s: str, error: bool = False) -> dict:
    out = {"content": [{"type": "text", "text": s}]}
    if error:
        out["isError"] = True
    return out


# ------- dispatch ----------------------------------------------------------

def handle(tok: "str | None", method: str, params: dict) -> "tuple[dict, int]":
    """POST /local/gateway. The token is all the authority there is."""
    sid = session_of(tok)
    s = store.get_session(sid) if sid else None
    if not s:
        return {"error": "unauthorized"}, 401
    if method == "tools/list":
        return {"tools": tools_for(s)}, 200
    if method != "tools/call":
        return {"error": f"no method {method}"}, 400
    name = params.get("name") or ""
    args = params.get("arguments") or {}
    if name not in tool_names(s) and name not in {t["name"] for t in _extras(s)}:
        return _text(f"{name} isn't available to this session.", error=True), 200
    try:
        return _call(s, name, args), 200
    except Exception as e:  # noqa: BLE001 - the agent reads it and routes around it
        print(f"[gateway] {name}: {e!r}", file=sys.stderr)
        return _text(f"{name} failed: {e}", error=True), 200


def _call(s: dict, name: str, a: dict) -> dict:
    from bridge import runner
    chat = store.get_session(s["parent_session"]) if s.get("parent_session") else s
    me = channel._name_of(s)
    job = runner.live_job(s["id"])
    if name == "delegate":
        return _delegate(s, job, a)
    if name == "spawn_on_node":
        return _spawn_on_node(s, job, a)
    if name == "send_message":
        to, text = str(a.get("to") or ""), str(a.get("text") or "")
        if not text.strip():
            return _text("The message is empty.", error=True)
        if to != "all" and channel._target(chat, to) is None:
            return _text(f'No agent is called "{to}". {_roster(chat)}', error=True)
        m = channel.post(chat, me, to, "message", text)
        if m["state"] == "dropped":
            return _text((m.get("meta") or {}).get("why") or "Dropped: you just sent them the same thing.")
        if m["state"] == "held":
            return _text("The channel is on hold. The user will see this and may release it.")
        return _text(f"Sent to {to}.")
    if name == "list_agents":
        return _text(_roster(chat))
    if name == "read_channel":
        rows = store.channel_messages(chat["id"], limit=min(int(a.get("limit") or 30), 200))
        return _text("\n\n".join(f"[{m['sender']} → {m['recipient']}] {m['body']}" for m in rows) or "Nothing yet.")
    if name == "review_helper_changes":
        return _text(channel.changes(chat, str(a.get("name") or "")))
    if name == "merge_helper_changes":
        return _text(channel.merge(chat, str(a.get("name") or "")))
    if name == "discard_helper_changes":
        return _text(channel.discard(chat, str(a.get("name") or "")))
    if name == "ask_user":
        return _ask_user(s, job, a)
    if name == "create_goal":
        objective = str(a.get("objective") or "").strip()
        if not objective:
            return _text("objective is required.", error=True)
        goals.create(s["id"], objective)
        return _text(f"Goal set. You will be prompted again after each turn, up to {goals.MAX_ITER}, "
                     "until you call update_goal.")
    if name == "update_goal":
        state = str(a.get("state") or "")
        if state not in (goals.COMPLETE, goals.BLOCKED):
            return _text("state must be complete or blocked.", error=True)
        if goals.mark(s["id"], state, str(a.get("note") or "").strip()) is None:
            return _text("No active goal.")
        return _text(f"Goal marked {state}.")
    if name == "get_goal":
        g = goals.get(s["id"])
        return _text(f"{g.get('objective')}\nState: {g.get('state')}\nTurns: {g.get('iter', 0)}/{goals.MAX_ITER}"
                     if g else "No active goal.")
    if name == "run_project":
        return _text(_run_project(s, a))
    if name in ("list_rivendell_tasks", "create_rivendell_task"):
        return _text(_rivendell(s, name, a))
    if name == "work_list":
        try:
            return _text(worklist.tool(s, a))
        except worklist.Refused as e:
            return _text(str(e), error=True)
    if name == "background_wait":
        try:
            mins = float(a.get("minutes"))
        except (TypeError, ValueError):
            return _text("minutes must be a number from 1 to 120.", error=True)
        if job is None or not hasattr(job, "set_bg_cap"):
            return _text("No turn is running here to set it for.", error=True)
        got = job.set_bg_cap(mins * 60)
        return _text(f"This turn now waits up to {got // 60} min of silence on background work.")
    if name == "spin_off":
        from bridge import spinoffs
        return spinoffs.offer(s, job, a)
    if name == "spinoff_status":
        from bridge import spinoff_follow
        return _text(spinoff_follow.tool(s, a))
    if name == "chat_plan":
        from bridge import chatplan
        try:
            return _text(chatplan.tool(s, a, job))
        except chatplan.Refused as e:
            return _text(str(e), error=True)
    if name == "use_lock":
        from bridge import butler_locks, butler_locks_node
        try:
            return _text(butler_locks_node.tool(s, a) if butler_locks_node.hub_of(s["id"]) else butler_locks.tool(s, a))
        except (butler_locks.Refused, butler_locks.Unreachable) as e:
            return _text(str(e), error=True)
    if name == "become_butler" or name.startswith("butler_"):
        from bridge import butler
        try:
            return _text(butler.tool(store.get_session(s["id"]) or s, name, a))
        except butler.Refused as e:
            return _text(str(e), error=True)
    if name == "find_tools":
        return _text(_find(s, a))
    if name == "call_tool":
        if a.get("server") == "mystical":
            inner = str(a.get("tool") or "")
            if not inner:
                return _text("Say which tool: call_tool takes server, tool and arguments.", error=True)
            if inner not in {t["name"] for t in _extras(s)}:
                return _text(f"{inner} isn't available to this session.", error=True)
            return gateway_tools.call(s, job, inner, a.get("arguments") or {})
        return _call_shared(s, a)
    if name in gateway_tools.HANDLED:
        return gateway_tools.call(s, job, name, a)
    return _text(f"Unknown tool: {name}", error=True)


def _roster(chat: dict) -> str:
    from bridge import agent_tree
    rows = [r for r in agent_tree.tree(chat) if r["kind"] == "member"]
    who = ["main: the chat's main agent"] + [
        f"{r['name']}: {r['status']} on {r['provider']}{', writer' if r['write'] else ', read only'}"
        for r in rows]
    names = ", ".join(p["name"] for p in profiles.all_profiles()) or "none"
    out = "Agents here:\n" + "\n".join(who) + f"\nProfiles a helper can use: {names}"
    from bridge import node_helpers
    if node_helpers.refusal(chat) is None:
        here = node_helpers.here_load()
        out += "\nMachines for spawn_on_node:\n" + "\n".join(
            [here] * bool(here) + [node_helpers.describe(m) for m in node_helpers.machines()])
    return out


def _delegate(s: dict, job, a: dict) -> dict:
    plan, why = channel.plan_tasks(s, a.get("tasks"))
    if why:
        return _text(why, error=True)
    # "Always allow in this turn" lives on the job, so it ends with the turn.
    if channel.needs_card(s) and not getattr(job, "helpers_ok", False):
        def on_answer(allow: bool, scope: str, note: str) -> str:
            if not allow:
                return "The user said not now. Carry on alone." + (f" They added: {note}" if note else "")
            if scope == "chat":
                channel.set_config(store.get_session(s["id"]), {"helpers": "auto"})
            elif scope == "turn":
                job.helpers_ok = True
            fresh, again = channel.plan_tasks(store.get_session(s["id"]), a.get("tasks"))
            return again or _started(s, fresh)
        summary, detail = channel.card_text(plan)
        # A permission card, drawn as every tool call's is, with how far an Allow may reach.
        return _show_card(job, s, {"kind": "permission", "tool_name": "delegate", "summary": summary,
                                   "detail": detail, "scopes": list(SCOPES)},
                          {"type": "permission", "tool_name": "delegate", "summary": summary,
                           "detail": detail, "scopes": list(SCOPES)}, on_answer, summary, tappable=True)
    return _text(_started(s, plan))


NODE_SCOPES = ("chat",)   # this call, or this folder on this machine in this chat: never a project or everywhere


def _spawn_on_node(s: dict, job, a: dict) -> dict:
    """Helpers on another machine (bridge/node_helpers.py). Always a card, unless the user
    allowed this folder on this machine in this chat: the chat's helper setting and their last message
    don't count here, and no wider allow exists."""
    from bridge import node_helpers
    plan, why = node_helpers.plan(s, a)
    if why:
        return _text(why, error=True)
    if node_helpers.approved(s, plan):
        return _text(_started_there(s, plan))
    if job is None:
        return _text("No turn is running to ask from.", error=True)

    def on_answer(allow: bool, scope: str, note: str) -> str:
        if not allow:
            return f"The user said not now to {plan['name']}. Carry on here." + (f" They added: {note}" if note else "")
        fresh, again = node_helpers.plan(store.get_session(s["id"]), a)
        again = again or node_helpers.drifted(plan, fresh)
        if again:
            return again
        if scope == "chat":
            node_helpers.approve(s, plan)
        return _started_there(s, plan)
    summary, detail = node_helpers.card_text(plan)
    card = {"tool_name": "spawn_on_node", "summary": summary, "detail": detail,
            "target": node_helpers.target(plan), "scopes": list(NODE_SCOPES)}
    # `input` is what a Butler's catch-up copies of a card (bridge/retro.py).
    return _show_card(job, s, {"kind": "permission", **card, "input": {"machine": plan["name"], "folder": plan["path"]}},
                      {"type": "permission", **card}, on_answer, f"{summary}, in {plan['path']}", tappable=True)


def _started_there(s: dict, plan: dict) -> str:
    from bridge import node_helpers
    lines = node_helpers.start(store.get_session(s["id"]), plan)
    if not any(" started on " in ln for ln in lines):
        return "\n".join(lines)      # nothing is coming to wake it
    return "\n".join(lines) + "\nEnd your turn: each result arrives as a message and wakes you."


def _started(s: dict, plan: list) -> str:
    lines = channel.start(store.get_session(s["id"]), plan)
    return "\n".join(lines) + "\nEnd your turn: each result arrives as a message and wakes you."


def _ask_user(s: dict, job, a: dict) -> dict:
    from bridge import runner
    questions = qshort.lift(a.get("questions"))
    if not isinstance(questions, list) or not questions:
        return _text("Give at least one question with options.", error=True)
    if job is None:
        return _text("No turn is running to ask from.", error=True)

    def on_answer(answers: list) -> str:
        return "The user answered your card:\n" + runner._format_answers(questions, answers)
    return _card(job, s, questions, on_answer)


def _run_project(s: dict, a: dict) -> str:
    """The same route the verify server's Run tool uses, from inside the bridge."""
    import json
    import urllib.error
    import urllib.request
    body = json.dumps({"action": "stop" if a.get("action") == "stop" else "start",
                       "cwd": s.get("work_cwd") or s.get("cwd") or "",
                       "cmd": str(a.get("command") or "").strip()}).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{config.DASH_PORT}/local/server", data=body, method="POST",
                                 headers={"Content-Type": "application/json", "X-Dash-Token": config.DASH_TOKEN})
    try:
        with urllib.request.urlopen(req, timeout=45) as r:
            data = json.load(r)
    except (urllib.error.URLError, OSError, ValueError) as e:
        return f"Could not start it: {e}"
    msg = data.get("message") or "Done."
    srv = data.get("server") or {}
    return f"{msg}\nThe human can follow it in the dashboard: {srv['url']}" if srv.get("url") else msg


def _rivendell(s: dict, name: str, a: dict) -> str:
    """Same functions as the Claude tools' route (POST /local/rivendell/work)."""
    from bridge import rivendell
    cwd = s.get("work_cwd") or s.get("cwd") or ""
    if name == "list_rivendell_tasks":
        return rivendell.work_list(cwd)
    return rivendell.work_create(cwd, title=str(a.get("title") or ""),
                                 description=str(a.get("description") or ""),
                                 board=str(a.get("board") or ""))


def _shared(s: dict) -> dict:
    return mcp_share.for_agent(_agent_of(s), s.get("cwd"), s.get("project"), s)


def _find(s: dict, a: dict) -> str:
    query, only = str(a.get("query") or "").lower(), str(a.get("server") or "")
    servers = _shared(s)
    if not query and not only:
        return "Servers: mystical (Mystical's own tools), " + (", ".join(sorted(servers)) or "none shared") \
            + ". Call find_tools with a query or a server to see tools."
    lines, problems = [], []
    if not only or only == "mystical":
        for t in _extras(s):
            hay = f"{t['name']} {t['description']}".lower()
            if not query or query in hay:
                lines.append(f"mystical / {t['name']}: {t['description'][:200]}\n  input: {shlex.quote(_schema(t))}")
    for name, d in servers.items():
        if only and name != only:
            continue
        try:
            tools = mcp_share.tools_of(name, d)
        except mcp_client.McpError as e:
            problems.append(f"{name}: {e}")
            continue
        for t in tools:
            tool = t.get("name") or ""
            hay = f"{tool} {t.get('description') or ''}".lower()
            if mcp_share.tool_allowed(name, tool) and (not query or query in hay):
                lines.append(f"{name} / {tool}: {(t.get('description') or '')[:200]}\n"
                             f"  input: {shlex.quote(_schema(t))}")
    return "\n".join(lines[:40] + problems) or "No tool matches."


def _schema(t: dict) -> str:
    import json
    return json.dumps(t.get("inputSchema") or {})[:800]


def _call_shared(s: dict, a: dict) -> dict:
    server, tool = str(a.get("server") or ""), str(a.get("tool") or "")
    d = _shared(s).get(server)
    if d is None:
        return _text(f"{server} isn't shared with this agent.", error=True)
    if not mcp_share.tool_allowed(server, tool):
        return _text(f"{tool} is held back: it can reveal secrets or change infrastructure. The user "
                     "can enable it by name in Settings.", error=True)
    try:
        res = mcp_share.call(server, d, tool, a.get("arguments") or {})
    except mcp_client.NeedsLogin:
        return _text(f"{server} needs a login. The user can do it in Settings, under shared servers.", error=True)
    except mcp_client.McpError as e:
        return _text(f"{server} / {tool} failed: {e}", error=True)
    return {"content": res.get("content") or [{"type": "text", "text": "(no output)"}],
            **({"isError": True} if res.get("isError") else {})}
