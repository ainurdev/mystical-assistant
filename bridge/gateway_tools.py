"""The Mystical tools beyond the basics: evidence, browser, memory, waiting, secrets.

The test for adding one: Bash is 78% of all tool calls here, so a tool that wraps what Bash
does fine earns nothing. Each of these does something Bash can't, or replaces something
agents kept hand-rolling (a browser driver in a scratch script, a by-eye comparison of test
failures against master).

They run in the bridge, so they work the same for any provider. A call must answer within
Kimi Code's 60 s MCP timeout, so anything slower runs in the background and reports back by
the same delivery the channel uses (channel._reach). Rare ones aren't listed up front: an
agent that loads every description eagerly pays for each one on every turn, so they sit
behind find_tools with the shared servers (EXTRA), and any name can still be called.

A figure (show_image, compare_images) is the agent showing you something, as opposed to a
picture it read to look at. It goes on the turn as its own `figure` event with a caption,
copied beside the turn's uploads like Attach's, so it's drawn large with the answer and
sent on Telegram. Stdlib only.
"""

import json
import mimetypes
import os
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
import uuid

from bridge import chat_images, config, devserver, git, handoff, profiles, sender, store

_MCP_S = 45
_CHECK_MAX_S = 1800
_LOG_TAIL = 6000
_FIGURE_MAX = 64 * 1024 * 1024
_SECRET_NAME = re.compile(r"^[A-Z][A-Z0-9_]{0,63}$")
_lock = threading.Lock()


def _t(name: str, description: str, props: "dict | None" = None, required: "list | None" = None) -> dict:
    return {"name": name, "description": description,
            "inputSchema": {"type": "object", "properties": props or {}, "required": required or []}}


_S = {"type": "string"}
_IMG = {"type": "string", "description": "Path to an image or video on this machine."}
SHOW = _t("show_image", "Put an image or video in front of the user, drawn large with your answer. This is how "
          "you show proof; a picture you only read to look at stays in the work log. The caption says what it "
          "proves, in one line: \"Checkout on a phone: the button no longer overlaps the total\". Capture at 2x "
          "and crop to the part that matters.",
          {"path": _IMG, "caption": {"type": "string", "description": "One line: what this shows."}},
          ["path", "caption"])
DATA = {"name": "show_data", "description": (
    "Draw a live sheet, chart, board or diagram in the chat. Use it in any conversation, whenever numbers or items "
    "would otherwise be a list or a Markdown table: test coverage or bundle size by folder, benchmarks, options side "
    "by side, a plan's status as a board, tasks, finances, a burndown; or a flowchart for how something works and a "
    "timeline for what happened, or a projection of a balance from dated amounts. Call it once per view; several in one answer are "
    "fine. Totals, burndown lines and counts are computed for you. Then keep your reply to what stands out. Use real "
    "data only, and say when it's partial."),
    "inputSchema": {"type": "object", "required": ["view", "title"], "properties": {
        "view": {"type": "string", "enum": ["table", "chart", "kanban", "stats", "diagram"]},
        "title": {"type": "string", "description": "What this is, as you'd say it to the user."},
        "caption": {"type": "string", "description": "Optional: one line on what stands out."},
        "source": {"type": "string", "description": "Where the data came from: Rivendell board X, Snelstart, bank CSV."},
        "as_of": {"type": "string", "description": "When it's from. Default: today."},
        "currency": {"type": "string", "description": "ISO code for money, like EUR."},
        "columns": {"type": "array", "items": {"type": "object"}, "description":
                    "table: [{key, label, type: text|number|money|percent|progress|date|link, currency}]; progress "
                    "draws a 0-100 value as a bar. "
                    "kanban: [{name, limit, cards: [{title, key, assignee, due, priority, tags, note, url}]}], "
                    "including empty columns."},
        "rows": {"type": "array", "items": {"type": "object"}, "description":
                 "table and chart: one object per row, keyed by column. Send amounts as plain JSON numbers. "
                 "Up to 5000 for a table, 500 for a chart."},
        "totals": {"type": "boolean", "description": "table: false hides the computed totals row."},
        "nodes": {"type": "array", "items": {"type": "object"}, "description":
                  "diagram, flow: [{id, label, note, comment, shape: process|decision|terminal, group, cluster}]. Laid out "
                  "for you, arrows routed like wires on a board. note shows under the label (keep it short); comment shows "
                  "when the user hovers or taps the step, so the detail goes there. group colours a step; cluster puts it in "
                  "a box."},
        "clusters": {"type": "array", "items": {"type": "object"}, "description":
                     "diagram, flow: named boxes round steps that belong together, [{id, label, comment, nodes: [ids]}]. "
                     "A step is in one box at most; boxes don't nest. comment shows on hover, like a step's."},
        "edges": {"type": "array", "items": {"type": "object"}, "description": "diagram, flow: [{from, to, label}]."},
        "direction": {"type": "string", "enum": ["right", "down"], "description": "diagram, flow. Default: fits the screen."},
        "kind": {"type": "string", "enum": ["bar", "bar_horizontal", "bar_stacked", "line", "step", "area", "donut", "burndown", "projection",
                                                   "flow", "timeline"], "description":
                 "diagram: flow or timeline. chart: projection works out a balance from start, events and scenarios, "
                 "so don't compute it yourself; step for values that jump; bar_horizontal for long labels; bar to compare, line or area over time, bar_stacked for parts of a whole over time, donut for "
                 "a few parts of one whole, burndown for work remaining (the ideal line is computed)."},
        "x": {"type": "string", "description": "chart: the row key for the x axis."},
        "series": {"type": "array", "items": {}, "description":
                   "chart: row keys to plot, or [{key, label, dashed, dashed_from}]; dashed_from is the x where a forecast starts. All on one axis, so same unit. Two different units "
                   "are two charts."},
        "format": {"type": "string", "enum": ["number", "money", "percent"], "description":
                   "chart: how values read. For percent, 12 means 12%."},
        "x_label": _S, "y_label": _S,
        "annotations": {"type": "array", "items": {"type": "object"}, "description":
                        "chart: pins explaining points, [{x, label, note, series}]."},
        "lines": {"type": "array", "items": {"type": "object"}, "description": "chart: reference lines, [{y, label}], like a goal or a limit."},
        "start": {"type": "number", "description": "projection: the balance it starts from."},
        "events": {"type": "array", "items": {"type": "object"}, "description":
                   "projection: amounts in every scenario, [{x: date, amount, label}], negative for money out."},
        "scenarios": {"type": "array", "items": {"type": "object"}, "description":
                      "projection: what-ifs to compare, [{label, events: [...]}]."},
        "from": {"type": "string", "description": "projection: first date. Default today."},
        "until": {"type": "string", "description": "projection: run on to this date."},
        "ideal_end": {"type": "number", "description": "burndown: where the ideal line ends. Default 0."},
        "items": {"type": "array", "items": {"type": "object"}, "description":
                  "stats: [{label, value, format: number|money|percent|text, currency, delta, note}]. "
                  "diagram, timeline: [{date, label, note, state: done|now|next}], in the order to show."}}}}
DESIGN = {"name": "show_design", "description": (
    "Show a designed page or pages to the user: it puts a PREVIEW DESIGN button in the chat, which opens the chat beside "
    "the live page, where they can point, draw, comment, tweak and remix. Use it for any UI you design, as self-contained "
    "HTML. When a design request is open, first show three rough directions as three pages, say how they differ, and ask "
    "which way to go; skip that for a small change or when the direction is set. Pass file to point at an HTML file, then "
    "keep editing that file: the user watches edits land, so don't call this again unless pages change. No network in "
    "the page except Google Fonts: inline scripts and CSS, and local images are inlined for you. Or pass url to show a "
    "running app or a public page in the same view: when the user asks to run the app and work on it together, start the "
    "dev server, then call this with its address. Their comments arrive as a message naming the element. find_tools has design_context (read this before designing), inspect_ui, "
    "critique_design and grab_style."),
    "inputSchema": {"type": "object", "required": ["title"], "properties": {
        "title": {"type": "string", "description": "What's being designed."},
        "board": {"type": "string", "description": "The board id, to add to or update one. Default: made from the title."},
        "pages": {"type": "array", "items": {"type": "object"}, "description":
                  "[{name, file, html or url, direction}]. direction says in a few words what this one is going for."}}}}
OFFER = _t("offer_review", "Ask the user whether to run a review loop, when you think a feature is complex enough to warrant one. Call "
           "this as your last step, once you're done with everything, then give your final answer. A Start review button appears "
           "after your answer.",
           {"kind": {"type": "string", "enum": ["code", "design", "other"], "description": "What's being reviewed. Default code."},
            "title": {"type": "string", "description": "As the card says it, like: Review the retry change?"},
            "detail": {"type": "string", "description": "Optional: one line on why it's worth it."},
            "focus": {"type": "string", "description": "What to look at: files, a board's id, risks."},
            "rounds": {"type": "integer", "description": "Most rounds, 1 to 5. Default 3."}}, ["title"])
COMPARE = _t("compare_images", "Show a before and an after side by side, with one caption saying what changed.",
             {"before": _IMG, "after": _IMG, "caption": _S}, ["before", "after", "caption"])
CHECKS = _t("run_checks", "Run this project's tests or checks and record the result in the chat, compared with "
            "the failures already known, so \"7 failed, the same as before\" is on record. It runs in the "
            "background and the result arrives as a message unless it finishes within seconds. When only that "
            "result is left, call wait_for with kind checks and the id you get, then end your turn. Set `command` "
            "once for a project and it's remembered. It runs in the chat's folder (its worktree): for a subfolder "
            "use `cd sub && …`, and join several checks with `&&`. The full log is kept and its path comes with the "
            "result, so don't pipe into `tail` or `grep`: that hides the exit code. Under a Butler that limits "
            "`tests` it waits for its turn by itself, so take no lock for it. It also waits by itself for room on this "
            "machine. If it may only start when something else is true, like a file being there, give that as "
            "`wait_until`: a wait inside `command` holds the slot.",
            {"command": {"type": "string", "description": "Leave out to use the project's own or a detected one."},
             "wait_until": {"type": "string", "description": "A quick shell command that exits 0 when the checks may "
                            "start, like `[ -e out/ready ]`. It is asked again until it does, for up to an hour, with no "
                            "slot held. No loop or sleep in it."},
             "baseline": {"type": "boolean", "description": "True: record these failures as the known ones. Only "
                          "on a clean base branch, or when the user says so."}})
DRIVE = _t("drive_page", "Open a page in a headless browser, go through steps with real clicks and keys, and get "
           "back screenshots, console errors, exceptions and failed requests. Use this instead of writing a "
           "browser script. Doesn't show anything to the user: call show_image for what they should see.",
           {"url": _S, "viewport": {"type": "string", "enum": ["desktop", "phone"]},
            "steps": {"type": "array", "description": "In order. Each is one of {click: 'visible text or /regex/'}, "
                      "{type: 'text'}, {key: 'Enter'}, {wait_for: 'visible text or /regex/'} (goes on once it shows, 20 s at "
                      "most), {wait: ms}, {scroll: pixels}, {eval: 'js'}, {shot: 'label'}. The whole call has 45 s, so "
                      "wait_for what the page shows when it is ready.",
                      "items": {"type": "object"}}}, ["url"])
# Loaded up front, out of tool search: an agent about to test or script a browser reaches for Bash
# when using these costs a ToolSearch first. The rest stay deferred so prompts don't grow.
CHECKS["_meta"] = DRIVE["_meta"] = {"anthropic/alwaysLoad": True}
REPORT = _t("show_report", "Present a Markdown file you wrote (a report, a review, a plan) as a card in the chat, "
            "instead of pasting it. Save it under .mystical/docs/ first.",
            {"path": _S, "title": _S, "summary": {"type": "string", "description": "One or two lines."}},
            ["path", "title"])
SEARCH = _t("search_chats", "Search earlier chats and saved lessons: what was decided, what was tried.",
            {"query": _S, "project_only": {"type": "boolean"}}, ["query"])
READ_CHAT = _t("read_chat", "Read an earlier chat that search_chats found: its prompts and answers, each turn's "
               "mode and model, and the permission and question cards it raised.",
               {"id": _S, "last": {"type": "integer", "description": "How many of its newest turns. Default 10."}},
               ["id"])
MESSAGE_CHAT = _t("message_chat", "Send a message into another chat of yours that search_chats or read_chat found, "
                  "as its next turn, marked as from this chat. For a chat that stopped while it still owed work.",
                  {"id": _S, "text": _S}, ["id", "text"])
WAIT = _t("wait_for", "Stop waiting by hand: end your turn after this, and you're woken when it's true. Waits on "
          "a time, a pull request's checks, a GitHub Actions run (a CI run, a deploy workflow) finishing, a local "
          "port answering, or run_checks you started here. A prompt from the user cancels it.",
          {"kind": {"type": "string", "enum": ["time", "pr", "run", "port", "checks"]},
           "checks": {"type": "array", "items": {"type": "string"}, "description": "checks: the ids run_checks gave "
                      "you, all you need. Only when nothing else is left to do or say until they finish. "
                      "One that passes doesn't end the wait for the others."},
           "seconds": {"type": "integer", "description": "time: how long from now."},
           "pr": {"type": "string", "description": "pr: its number or URL."},
           "run": {"type": "string", "description": "run: the GitHub Actions run's id or URL (gh run list shows them)."},
           "port": {"type": "integer"}, "then": {"type": "string", "description": "What you'll do next."}},
          ["kind", "then"])
WAIT_SESSION = _t("wait_for_session", "Wake when another session here finishes its turn. End your turn after this.",
                  {"session": {"type": "string", "description": "Its id, or words from its title. ? lists them."},
                   "then": _S}, ["session"])
NOTIFY = _t("notify_me", "Ping the user now on their phone, without ending your turn. For something they'd want "
            "to know before you finish. Not for routine progress.",
            {"title": _S, "body": _S}, ["title"])
LOGS = _t("server_logs", "Read the output of this project's dev server, the one run_project started.",
          {"lines": {"type": "integer"}})
USAGE = _t("usage_left", "How much of the current account's usage is left, so you can pace long work.")
SECRET = _t("request_secret", "Ask the user for a key or password. They paste it in a card, and it goes straight to "
            "this project's .env without passing through you or the chat. Use this instead of asking in text. "
            "Your code reads it from the environment or the file.",
            {"name": {"type": "string", "description": "The variable name, like STRIPE_KEY."},
             "why": {"type": "string", "description": "What it's for, in one line."}}, ["name", "why"])
SCREENSHOT = _t("screenshot", "Look at a page: returns a screenshot to you alone. Use show_image for what the user should see.",
                {"url": _S, "width": {"type": "integer"}, "height": {"type": "integer"}}, ["url"])
RECORD = _t("record", "Record a page to a video and put it in the chat. Returns its final frame. It runs up to 40 s.",
            {"url": _S, "seconds": {"type": "integer"}, "caption": _S}, ["url"])

OPEN_SITE = _t("open_site", "Open a site for the user in the Mystical browser: a real window on their screen, on a profile of its "
               "own that keeps their sign-ins, with Mystical's comment tool. They pin comments on the page and send them "
               "here as a message naming each element, with a picture of it. Use it when they want to look at or comment "
               "on a site, staging or live, or when show_design's view can't load it (its sign-in or security blocks a frame).",
               {"url": {"type": "string", "description": "The address, like staging.example.com/planning."}}, ["url"])
_COMMENTS = {"type": "array", "items": {"type": "object"}, "description":
             "[{at, text, side}]. at is the line or stretch it's about, as line:char from 1, both ends included: \"12\", "
             "\"12-14\", \"2:20\" (to the end of line 2) or \"2:20-3:4\". Numbers are the ones shown, so they count from "
             "old_start/new_start. side is old or new; default new. It's underlined and shows on hover, so keep it to what "
             "that code does or why it changed."}
DIFF = {"name": "show_diff", "description": (
    "Show the user code in the chat, as a diff or as plain code, with comments on lines or a stretch within them. Use it "
    "instead of a code block when you're explaining code or a change: what a fix changed, how a function works, what to "
    "edit. Give old and new for a diff, or just code. The user picks how a diff reads (unified, side by side, or the two "
    "versions side by side); that's their setting, not yours. Send the real code, not a paraphrase."),
    "inputSchema": {"type": "object", "required": ["title"], "properties": {
        "title": {"type": "string", "description": "What this is, as you'd say it to the user."},
        "caption": {"type": "string", "description": "Optional: one line on what stands out."},
        "path": {"type": "string", "description": "One file: its path, shown as its name."},
        "language": {"type": "string", "description": "For colouring: python, typescript, go..."},
        "old": {"type": "string", "description": "One file: the code before. Leave out to show code without a change."},
        "new": {"type": "string", "description": "One file: the code after."},
        "code": {"type": "string", "description": "One file: code to show without a change (same as new with no old)."},
        "old_start": {"type": "integer", "description": "The line number old starts at, when it's an excerpt. Default 1."},
        "new_start": {"type": "integer", "description": "The line number new starts at, when it's an excerpt. Default 1."},
        "comments": _COMMENTS,
        "files": {"type": "array", "items": {"type": "object"}, "description":
                  "Several files instead: [{path, language, old, new, code, old_start, new_start, comments}]. Up to 20."}}}}
BROWSER = {"name": "browser", "description": (
    "Drive this chat's browser: the one the user sees in the design view, on the page's real origin, keeping the "
    "project's sign-ins and storage between turns until someone clears it. Use it to test the app you're building: "
    "open, read the page as text with refs, click and type, check console and failed requests, screenshot. Actions "
    "after open, click, type and key return the page as text; pass screenshot: true to also see it. Targets: a ref "
    "from read (e12), text=Sign in, /regex/, or a CSS selector. mode: stream (Chromium here, real input, the default "
    "unless the user set native) or native (the desktop app's own web view, which the user sees directly; script "
    "events only). Each mode has its own storage. If a page misbehaves in one (CORS, a sign-in that won't stick, "
    "input it ignores), try action mode to switch, and tell the user why. clear_storage signs the project out; only "
    "when the user asks or a test needs a clean start."),
    "inputSchema": {"type": "object", "required": ["action"], "properties": {
        "action": {"type": "string", "enum": ["open", "read", "click", "type", "select", "key", "scroll", "screenshot",
                                              "eval", "back", "forward", "reload", "tabs", "tab", "console", "network",
                                              "clear_storage", "mode"]},
        "url": {"type": "string", "description": "open: the address, like localhost:5173/login."},
        "target": {"type": "string", "description": "click, type, select, scroll: e12, text=…, /regex/ or a CSS selector."},
        "text": {"type": "string", "description": "type: what to type. Replaces the field's text unless clear is false."},
        "clear": {"type": "boolean"}, "submit": {"type": "boolean", "description": "type: press Enter after."},
        "value": {"type": "string", "description": "select: the option's value or label."},
        "key": {"type": "string", "description": "key: Enter, Escape, Tab, ArrowDown, a character, or a combo like Control+a."},
        "dy": {"type": "integer", "description": "scroll: pixels down (negative for up). Default 600."},
        "js": {"type": "string", "description": "eval: an expression; its value comes back as JSON."},
        "id": {"type": "string", "description": "tab: the id tabs listed."},
        "mode": {"type": "string", "enum": ["stream", "native"], "description": "Run this call in that engine; with action mode, switch the chat's browser."},
        "why": {"type": "string", "description": "mode: one line for the user on why you switched."},
        "both": {"type": "boolean", "description": "clear_storage: both engines' storage, not just the current one."},
        "full": {"type": "boolean", "description": "screenshot: the whole page, not just what's on screen."},
        "screenshot": {"type": "boolean", "description": "Also return a screenshot."},
        "read": {"type": "boolean", "description": "false: don't return the page text after an action."}}}}
# Listed for every session that gets the gateway.
CORE_ALL = (SHOW, DATA, DIFF, DESIGN, OFFER, CHECKS, DRIVE, OPEN_SITE, BROWSER)
# Reached through find_tools: rarely used, so they don't cost every turn.
DESIGN_CONTEXT = _t("design_context", "What's already decided in this project: its DESIGN.md, CSS variables, components, "
                    "the references the user keeps and existing boards. Read it before designing, and reuse what's there.", {}, [])
INSPECT = _t("inspect_ui", "Open a page and get measured facts: overflow, content cut off, contrast, tap targets, broken images, "
             "axe's WCAG A and AA violations, fonts and sizes in use, hand-typed colours, plus full-length screenshots. Phone and desktop width unless you give "
             "widths, like [340] for a side panel. Use before saying a design is done, and with steps for states you can click to.",
             {"board": _S, "page": _S, "url": _S,
              "widths": {"type": "array", "items": {"type": "integer"}, "description": "Up to 4. Treated as mouse-driven unless touch is true."},
              "height": {"type": "integer", "description": "Window height, when the page fills it. Default: tall enough to see everything."},
              "selector": {"type": "string", "description": "Check and picture this element only."},
              "touch": {"type": "boolean", "description": "With widths: emulate a phone and check tap targets."},
              "steps": {"type": "array", "items": {"type": "object"}, "description":
                        "Done before looking, as in drive_page: {click: 'text'}, {type}, {key}, {wait}, {scroll}, {eval}."}}, [])
CRITIQUE = _t("critique_design", "An independent, skeptical review of a board's page by a model that didn't make it: it lists its "
              "problems against Nielsen's heuristics, ranked P0 (the job can't be done) to P3 (polish), each with a fix. It takes a "
              "minute or two: if it says it's running, call again. It finds defects and isn't a judge: check each one, fix what's "
              "right, and tell the user what you skipped.",
              {"board": _S, "page": _S, "fresh": {"type": "boolean", "description": "Ask again after your changes."},
               "bold": {"type": "boolean", "description": "The page leaves the house look on purpose: also flag the template look AI models fall into."}}, ["board"])
GRAB_STYLE = _t("grab_style", "Read a public page's fonts, sizes, colours, radii and spacing, with a screenshot, as a direction "
                "to work from when the user says \"like this\". Don't copy its code or content.",
                {"url": _S, "note": _S}, ["url"])
DOCS_OUTLINE = _t("docs_outline", "Set the project's table of contents, before writing any docs page. The user sees it in their Docs tab, and "
                  "only asks for pages after looking it over. Pages already written keep their text if their id stays.",
                  {"location": {"type": "string", "description": "hidden, or a folder in the project like docs. Only needed the first time."},
                   "title": _S, "pages": {"type": "array", "items": {"type": "object"}, "description": "[{id, title, group, summary, sources: [files it's about]}]."}}, ["pages"])
DOC_PAGE = _t("doc_page", "Write one docs page from the contents, as Markdown. Read the code first. A fenced ```view block holding show_data's "
              "arguments as JSON draws a live chart, table or diagram, and is checked as you save.",
              {"id": _S, "markdown": _S, "sources": {"type": "array", "items": {"type": "string"}, "description": "The files it's about, so it can tell when it's gone stale."}}, ["id", "markdown"])
READ_DOCS = _t("read_docs", "The project's docs: with no arguments the contents and what's stale, with id or path a page, with query the pages "
               "mentioning it. Models wrote them: where they disagree with the code, trust the code.",
               {"id": _S, "path": _S, "query": _S}, [])
EXTRA_ALL = (DOCS_OUTLINE, DOC_PAGE, READ_DOCS, DESIGN_CONTEXT, INSPECT, CRITIQUE, GRAB_STYLE, COMPARE, REPORT, SEARCH, READ_CHAT, MESSAGE_CHAT, WAIT, NOTIFY, LOGS, USAGE, SECRET)
# Device runs aren't here: they run under a device's Claude account and their route finds
# the session by its Claude id, so an agent session has nothing to send.
EXTRA_AGENT = (WAIT_SESSION, SCREENSHOT, RECORD)
HANDLED = {t["name"] for t in (*CORE_ALL, *EXTRA_ALL, *EXTRA_AGENT)}


def _text(s: str, error: bool = False) -> dict:
    out = {"content": [{"type": "text", "text": s}]}
    if error:
        out["isError"] = True
    return out


def _cwd(s: dict) -> str:
    return s.get("work_cwd") or s.get("cwd") or config.BASE_PATH


def call(s: dict, job, name: str, a: dict) -> dict:
    fn = _FUNCS.get(name)
    return fn(s, job, a) if fn else _text(f"Unknown tool: {name}", error=True)


# ------- figures ---------------------------------------------------------------

def _copy_in(job_id: str, path: str, tag: str) -> "tuple[str | None, str | None]":
    path = os.path.abspath(os.path.expanduser(str(path or "").strip()))
    if not os.path.isfile(path):
        return None, f"Nothing at {path}."
    kind = mimetypes.guess_type(path)[0] or ""
    if not kind.startswith(("image/", "video/")) or kind == "image/svg+xml":
        return None, f"Not an image or video: {path}."
    if os.path.getsize(path) > _FIGURE_MAX:
        return None, f"{path} is too big to show."
    d = os.path.join(config.UPLOAD_DIR, job_id)
    os.makedirs(d, exist_ok=True)
    out = os.path.join(d, f"{tag}-{os.path.basename(path)}")
    shutil.copy2(path, out)
    return out, None


def _figure(s: dict, job, items: list, caption: str, kind: str) -> dict:
    caption = " ".join(str(caption or "").split())[:400]
    if not caption:
        return _text("Say what it shows: a caption is required.", error=True)
    if job is None:
        return _text("No turn is running to show this in.", error=True)
    tag = f"fig-{int(time.time() * 1000)}"
    images = []
    for i, p in enumerate(items):
        got, why = _copy_in(job.id, p, f"{tag}-{i}")
        if why:
            return _text(why, error=True)
        images.append(got)
    ref = _next_ref(job)
    job.add({"type": "figure", "kind": kind, "images": images, "caption": caption, "ref": ref})
    _send_figure(s, job, images, caption)
    return _text(f"It's in the chat, with your caption. The user can see it now. {_placed(job, ref)}")


def _send_figure(s: dict, job, images: list, caption: str) -> None:
    """Pictures you were shown reach Telegram too; ones an agent only looked at don't."""
    if not getattr(job, "tg_live", False):
        return
    from bridge import telegram, tgtopics
    try:
        thread = tgtopics.thread_for(job.chat_id, s["id"])
        for p in images:
            if (mimetypes.guess_type(p)[0] or "").startswith("image/"):
                telegram.send_photo(job.chat_id, p, caption=caption[:900], thread=thread)
    except Exception as e:  # noqa: BLE001 - the chat still has it
        print(f"[gateway_tools] telegram figure: {e!r}", file=sys.stderr)


def _next_ref(job) -> str:
    """A view's name within its turn, for placing it in the answer."""
    job.view_refs = getattr(job, "view_refs", 0) + 1
    return f"v{job.view_refs}"


def _placing(ref: str) -> str:
    return f"It goes above your answer; to put it mid-answer instead, write [[view:{ref}]] on its own line there."


def _placed(job, ref: str) -> str:
    """How to place a view: said once a turn, as it's the same each time. After that, its name."""
    if getattr(job, "told_placing", False):
        return f"Its marker is [[view:{ref}]]."
    job.told_placing = True
    return _placing(ref)


def _show_data(s: dict, job, a: dict) -> dict:
    """A sheet, chart or board on the turn (bridge/data_views.py)."""
    from bridge import data_views
    if job is None:
        return _text("No turn is running to show this in.", error=True)
    try:
        ev, notes = data_views.build(a)
    except data_views.Refused as e:
        return _text(str(e), error=True)
    ev["ref"] = _next_ref(job)
    job.add(ev)
    said = f"It's in the chat: {data_views.describe(ev)}. {_placed(job, ev['ref'])} Keep your reply short and don't repeat the data."
    if notes:
        said += f"\n{len(notes)} value(s) couldn't be read and show blank:\n" + "\n".join(notes[:10])
    return _text(said)


def _show_diff(s: dict, job, a: dict) -> dict:
    """Code or a diff with comments on the turn (bridge/data_views.py _diff)."""
    return _show_data(s, job, {**a, "view": "diff"})


def _review_prompt(kind: str, focus: str, rounds: int) -> str:
    """What pressing Start review sends: the loop, spelled out, as this is its only instruction."""
    look = ("Run inspect_ui, then critique_design with fresh set to true, for each page" if kind == "design"
            else "Have a separate reviewer that didn't write this check it, using the code-review skill, a read-only helper or a subagent")
    about = f" Look at: {focus}." if focus else ""
    return (f"Start the review loop you offered, for at most {rounds} round{'' if rounds == 1 else 's'}.{about} In each round: {look}. "
            "Verify each finding yourself before acting on it, fix the ones that are real, and run the checks. Stop early once a round "
            "finds nothing real. Then tell me what was found and fixed, and what you chose not to fix and why. Don't commit or push "
            "unless I've asked for that.")


def _offer_review(s: dict, job, a: dict) -> dict:
    """A card after the final answer (components/OfferCard), for the user to start a review from."""
    if job is None:
        return _text("No turn is running to offer this in.", error=True)
    title = " ".join(str(a.get("title") or "").split())[:120]
    if not title:
        return _text("Give the card a title: what would be reviewed, as a question.", error=True)
    kind = a.get("kind") if a.get("kind") in ("code", "design", "other") else "code"
    try:
        rounds = max(1, min(5, int(a.get("rounds") or 3)))
    except (TypeError, ValueError):
        rounds = 3
    focus = " ".join(str(a.get("focus") or "").split())[:400]
    job.add({"type": "offer", "kind": kind, "title": title, "detail": " ".join(str(a.get("detail") or "").split())[:200],
             "rounds": rounds, "prompt": _review_prompt(kind, focus, rounds)})
    return _text("The button will appear after your final answer.")


def _design_root(s: dict) -> str:
    root = chat_images.root_of(s.get("cwd"))
    if not root:
        raise OSError("This chat has no project folder.")
    return root


def _show_design(s: dict, job, a: dict) -> dict:
    """A board, and the button that opens it (bridge/design_board.py)."""
    from bridge import butler_designs, design_board
    if job is None:
        return _text("No turn is running to show this in.", error=True)
    try:
        # the chat the user sees, not a helper inside it: the board links back to it
        meta = design_board.put(_design_root(s), s.get("cwd"), a, s.get("parent_session") or s.get("id") or "")
    except (design_board.Refused, OSError) as e:
        return _text(str(e), error=True)
    ref = _next_ref(job)
    job.add({"type": "design", "board": meta["id"], "title": meta["title"], "pages": [p["name"] for p in meta["pages"]], "ref": ref,
             **({"live": True} if butler_designs.all_live(meta) else {})})
    from bridge import design_proxy
    files = "\n".join(f"{p['name']}: {p['file']}" for p in meta["pages"] if p.get("file"))
    down = [p["url"] for p in meta["pages"] if p.get("url") and not design_proxy.answering(p["url"])]
    said = f"The PREVIEW DESIGN button is in the chat (board {meta['id']}). "
    if files:
        said += f"Edit these files and the user sees it live:\n{files}\n"
    if any(p.get("url") for p in meta["pages"]):
        said += "A page at an address shows whatever that server serves, so your edits to the app show as it reloads.\n"
    if down:
        said += f"Nothing is answering yet at {', '.join(down)}. Check the server is up.\n"
    return _text(f"{said}Let them comment. {_placed(job, ref)}")


def _open_site(s: dict, job, a: dict) -> dict:
    """The Mystical browser (bridge/site_browser.py), and its card in the chat."""
    from bridge import site_browser
    try:
        # The chat the user sees, not a helper inside it: its card asks after that one.
        got = site_browser.open_site(s.get("parent_session") or s["id"], str(a.get("url") or ""))
    except site_browser.Refused as e:
        return _text(str(e), error=True)
    if job is not None:
        job.add({"type": "browser", "url": got["url"], "profile": got["profile"]})
    return _text(f"Opened {got['url']} in the Mystical browser. Each time they press Send, their comments start a new chat "
                 "on this project, so nothing comes back here and there's nothing to wait for.")


def _browser(s: dict, job, a: dict) -> dict:
    """The chat's design browser (bridge/design_browser.py). It can wait on a page, so it runs within
    the MCP timeout by keeping each wait short there."""
    import base64
    from bridge import cdp, design_browser
    try:
        root = _design_root(s)
    except OSError as e:
        return _text(str(e), error=True)
    sid = s.get("parent_session") or s["id"]
    try:
        got = design_browser.act(sid, root, a)
    except (design_browser.Refused, cdp.CDPError) as e:
        return _text(str(e), error=True)
    if job is not None and a.get("action") == "open" and not getattr(job, "browser_card", False):
        # Once a turn: the card that opens the design view on this chat's browser.
        try:
            from bridge import design_board
            r, _code = design_board.live(root, {"url": got.get("url") or a.get("url"), "board": f"browser-{sid[:8]}",
                                                "name": "Browser"})
            meta = design_board.load(root, r["board"])
            job.add({"type": "design", "board": meta["id"], "title": meta.get("title") or "Browser",
                     "pages": [p["name"] for p in meta["pages"]], "ref": _next_ref(job)})
            job.browser_card = True
        except Exception:  # noqa: BLE001 - a private address can't be a board page; the browser still works
            pass
    if job is not None and got.get("switched"):
        job.add({"type": "browser_mode", "mode": got["mode"], "why": str(a.get("why") or "")[:200]})
    blocks = [{"type": "text", "text": got["text"]}]
    if got.get("image"):
        blocks.append({"type": "image", "data": base64.b64encode(got["image"]).decode(), "mimeType": "image/png"})
    return {"content": blocks}


def _design_context(s: dict, job, a: dict) -> dict:
    from bridge import design_audit
    try:
        return _text(design_audit.context(_design_root(s)))
    except OSError as e:
        return _text(str(e), error=True)


def _inspect_ui(s: dict, job, a: dict) -> dict:
    import base64
    from bridge import design_audit, design_board
    try:
        facts, shots = design_audit.inspect(_design_root(s), a)
    except (design_board.Refused, OSError) as e:
        return _text(str(e), error=True)
    blocks = [{"type": "text", "text": facts}]
    for i, sh in enumerate(shots):
        if i < 4:       # the facts cover every width; a result can only hold so many pictures
            with open(sh, "rb") as f:
                blocks.append({"type": "image", "data": base64.b64encode(f.read()).decode(), "mimeType": "image/png"})
        shutil.rmtree(os.path.dirname(sh), ignore_errors=True)
    return {"content": blocks}


def _critique_design(s: dict, job, a: dict) -> dict:
    from bridge import design_audit, design_board
    try:
        got = design_audit.critique(_design_root(s), a, s["chat_id"])
        # Long enough for most reviews, short of the MCP timeout.
        deadline = time.time() + 40
        while got["state"] == "running" and time.time() < deadline:
            time.sleep(2)
            got = design_audit.critique(_design_root(s), {k: v for k, v in a.items() if k != "fresh"}, s["chat_id"])
    except (design_board.Refused, OSError) as e:
        return _text(str(e), error=True)
    if got["state"] == "running":
        return _text("Still reviewing. Call this again in a moment.")
    if got["state"] == "failed":
        return _text(got.get("error") or "The review failed.", error=True)
    return _text(json.dumps({k: got.get(k) for k in ("verdict", "fixes")}, ensure_ascii=False, indent=1))


def _grab_style(s: dict, job, a: dict) -> dict:
    from bridge import design_audit
    try:
        out, code = design_audit.reference(_design_root(s), {"url": a.get("url"), "note": a.get("note")})
    except OSError as e:
        return _text(str(e), error=True)
    if code != 200:
        return _text(out.get("error") or "Couldn't read it.", error=True)
    return _text(json.dumps(out["reference"], ensure_ascii=False, indent=1))


def _docs(s: dict, a: dict, name: str) -> dict:
    from bridge import project_docs
    try:
        root = _design_root(s)
        if name == "read":
            return _text(project_docs.for_agents(root, a))
        if name == "outline":
            got = project_docs.outline(root, a)
            return _text(f"The contents are in the user's Docs tab, with {got['pages']} pages in {got['folder']}. Don't write pages until they ask.")
        got = project_docs.write_page(root, a)
        return _text(f"Saved {got['path']}, with {got['views']} live view(s). It's in their Docs tab now.")
    except (project_docs.Refused, OSError) as e:
        return _text(str(e), error=True)


def _docs_outline(s: dict, job, a: dict) -> dict:
    return _docs(s, a, "outline")


def _doc_page(s: dict, job, a: dict) -> dict:
    return _docs(s, a, "page")


def _read_docs(s: dict, job, a: dict) -> dict:
    return _docs(s, a, "read")


def _show_image(s: dict, job, a: dict) -> dict:
    return _figure(s, job, [a.get("path")], a.get("caption"), "shown")


def _compare(s: dict, job, a: dict) -> dict:
    return _figure(s, job, [a.get("before"), a.get("after")], a.get("caption"), "compare")


# ------- run_checks ----------------------------------------------------------------

def _checks_path(root: str) -> str:
    return os.path.join(root, ".mystical", "checks.json")


def _read_checks(root: str) -> dict:
    try:
        with open(_checks_path(root), encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


_checks_file = threading.Lock()      # checks.json is read, changed and written: two checks that end together both keep their say
_LOGS_KEEP = 20


def _write_checks(root: str, d: dict) -> None:
    devserver.mystical_dir(root)
    tmp = _checks_path(root) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, indent=2)
    os.replace(tmp, _checks_path(root))


def detect_command(root: str) -> "str | None":
    """The obvious test command for a repo, or None."""
    has = lambda *p: os.path.exists(os.path.join(root, *p))  # noqa: E731
    if has("tests") and (has("pytest.ini") or has("pyproject.toml") or has("setup.py") or has("tests", "conftest.py")):
        return "python3 -m pytest tests/ -q"
    if has("package.json"):
        try:
            with open(os.path.join(root, "package.json"), encoding="utf-8") as f:
                if "no test specified" not in (json.load(f).get("scripts") or {}).get("test", "no test specified"):
                    return "npm test --silent"
        except (OSError, ValueError):
            pass
    if has("go.mod"):
        return "go test ./..."
    if has("Cargo.toml"):
        return "cargo test"
    return None


_ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
_COUNTED = (r"\d+ (?:passed|failed|skipped|deselected|xfailed|xpassed|warnings?|errors?|rerun|flaky|interrupted|"
            r"did not run|subtests (?:passed|failed|skipped))")
# A runner's own summary, whole lines only: a check prints text of its own, and "1 failed" in it is no result.
_SUMMARY = re.compile(
    rf"^[= \t]*({_COUNTED}(?:, {_COUNTED})*)(?: in [\d.]+s)?(?: \([^()\n]*\))?[= \t]*$"      # pytest, Playwright (a line per count)
    r"|^(?:[\w@/.:-]{1,80}(?: [\w.:-]{1,40})?:)?[ \t]*Tests:?[ \t]+(\d+ (?:passed|failed|skipped|todo|expected fail)\b.*)$"         # vitest, jest, a workspace's name before it; not their count of files
    r"|^test result: \w+\. (\d+ passed; .*)$", re.M)                                       # cargo, one per binary
_NODE_SUMMARY = re.compile(r"^[ℹ#] pass (\d+)\n[ℹ#] fail (\d+)(?:\n[ℹ#] cancelled (\d+))?(?:\n[ℹ#] skipped (\d+))?$",
                           re.M)                                                                  # node --test, spec and TAP
_FAIL_LINE = re.compile(r"^(?:FAILED|ERROR)[ \t]+(\S+)|^[ \t]*(?:FAIL|✕|×)[ \t]+(.+?)[ \t]*$|^--- FAIL: (\S+)"
                        r"|^[ \t]*✖ (.+ \([\d.]+m?s\))$|^[ \t]*not ok \d+ - (?!.* # (?:TODO|SKIP))(.+)$", re.M)
_TOOK = re.compile(r"\s+(?:\([\d.]+ ?m?s\)|\d+ms)$|\t[\d.]+s$")     # in a name, it would make a known failure look new


def parse_output(out: str) -> dict:
    """Numbers and failing names from the common runners' output, added up when several ran. What it
    can't read stays None and the exit code speaks for itself. All of it is read: node --test prints its
    failures after its summary, and another runner may follow. The dashboard's copy, for a session's
    own commands, is testResult (lib/bashkind.ts): tests/fixtures/check_logs.json holds both."""
    out = _ANSI.sub("", out)
    nums = {"passed": None, "failed": None, "skipped": None}

    def add(key, n):
        if n or key == "passed":            # a zero of the others is left out, as pytest does
            nums[key] = (nums[key] or 0) + n
    for m in _SUMMARY.finditer(out):
        for n, key in re.findall(r"(\d+) (passed|failed|error|skipped|ignored)", next(g for g in m.groups() if g)):
            add({"ignored": "skipped", "error": "failed"}.get(key, key), int(n))
    for m in _NODE_SUMMARY.finditer(out):
        passed, failed, cancelled, skipped = (int(g or 0) for g in m.groups())
        add("passed", passed)
        add("failed", failed + cancelled)
        add("skipped", skipped)
    names = sorted({_TOOK.sub("", next(g for g in m.groups() if g)) for m in _FAIL_LINE.finditer(out)})[:200]
    return {**nums, "failures": names}


_procs: "set[subprocess.Popen]" = set()      # the checks that run now, each the leader of its own process group
_procs_lock = threading.Lock()


def _signal_group(p, sig) -> bool:
    """Signal a check's whole group (0: only ask). False when nothing is left of it."""
    try:
        os.killpg(p.pid, sig)
        return True
    except PermissionError:
        return True
    except OSError:
        return False


def _group_over(p, until: float) -> bool:
    """Wait until nothing of a check's group is left, or `until` (monotonic)."""
    pause = 0.05
    while True:
        p.poll()                        # reaps the shell: a zombie still counts as its group
        if not _signal_group(p, 0):
            return True
        if time.monotonic() >= until:
            return False
        time.sleep(pause)
        pause = min(pause * 1.5, 1.0)


def _end_group(p) -> None:
    for sig, wait in ((signal.SIGTERM, 3), (signal.SIGKILL, 5)):
        if not _signal_group(p, sig) or _group_over(p, time.monotonic() + wait):
            return


def stop_checks() -> None:
    """The bridge goes down (after state.shutting_down is up): its checks go with it, as they always did. A
    group of its own is out of reach of what stops the bridge's, and of an in-place re-exec."""
    with _procs_lock:
        procs = list(_procs)
    ends = [threading.Thread(target=_end_group, args=(p,), daemon=True) for p in procs]
    for t in ends:
        t.start()
    for t in ends:
        t.join(9)


def _said(raw) -> str:
    return raw.decode("utf-8", "replace") if isinstance(raw, bytes) else raw or ""


def _keep_log(cwd: str, cid: str, out: str) -> str:
    """A check's own log: two that run side by side never write into, or point at, each other's."""
    try:
        # Where the command ran, so a worktree keeps its own log; absolute, so any folder can open it.
        d = os.path.join(devserver.mystical_dir(cwd), "checks")
        os.makedirs(d, exist_ok=True)
        log = os.path.join(d, f"{cid}.log")
        with open(log, "w", encoding="utf-8") as f:
            f.write(out)
    except OSError:
        return ""
    try:
        old = sorted((e for e in os.scandir(d) if e.name.endswith(".log")), key=lambda e: e.stat().st_mtime)
        for e in old[:-_LOGS_KEEP]:
            os.unlink(e.path)
    except OSError:
        pass            # another check that ended now cleared it first
    return log


def _files_now(cwd: str) -> "dict | None":
    """Size and modified time of every file git doesn't ignore in the checkout around `cwd`. None without git, or
    when they can't be read: a check never fails for this. Times, not contents: cheap on a big repo, and an edit
    that was undone still counts, since the run may have read it half done.
    shortcut: an edit inside a submodule isn't seen, nor anything when git needs over 5 s to list the files, and
    neither is said. List each submodule too, or say that the look failed, once a project here needs it."""
    try:
        rc, top, _ = git._run(cwd, "rev-parse", "--show-toplevel", timeout=5, errors="surrogateescape")  # noqa: SLF001
        if rc:
            return None
        top = top.rstrip("\n")
        rc, out, _ = git._run(top, "ls-files", "-z", "--cached", "--others", "--exclude-standard",  # noqa: SLF001
                              timeout=5, errors="surrogateescape")
        if rc:
            return None
        files = {}
        for name in git._ztokens(out):  # noqa: SLF001
            try:
                st = os.lstat(os.path.join(top, name))
            except OSError:
                continue                # tracked, and deleted
            if not stat.S_ISDIR(st.st_mode):        # a repo inside this one
                files[name] = (st.st_size, st.st_mtime_ns)
        return files
    except Exception as e:  # noqa: BLE001
        print(f"[checks] files: {e!r}", file=sys.stderr)
        return None


def _changed(before: "dict | None", after: "dict | None") -> list:
    """Names that were edited, added or deleted between two _files_now, by an agent, by you or by the check itself."""
    if before is None or after is None:
        return []
    return sorted(os.fsencode(f).decode("utf-8", "replace") for f in before.keys() | after.keys()
                  if before.get(f) != after.get(f))


def _run_checks_now(s: dict, job, cmd: str, root: str, baseline: bool, cwd: str, cid: str = "", launch=None) -> dict:
    """Run it and read what came out. `launch(start)` calls start() when the process may exist, or raises."""
    # Its wait for a slot is over here. Not inside launch(): that holds the lock every slot goes through.
    before = _files_now(cwd)
    t0 = time.time()

    def start():
        p = subprocess.Popen(cmd, shell=True, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                             errors="replace", env={**os.environ, "CI": "1"}, start_new_session=True)
        with _procs_lock:
            _procs.add(p)
        return p
    p = launch(start) if launch else start()
    try:
        try:
            out, err = p.communicate(timeout=_CHECK_MAX_S)
            out, code = out + err, p.returncode
        except subprocess.TimeoutExpired:
            _end_group(p)
            try:
                out, _ = p.communicate(timeout=5)
            except subprocess.TimeoutExpired as e:      # something that left the group still holds the pipe
                out = _said(e.stdout)
            out, code = out[-_LOG_TAIL:] + "\n(timed out)", 124
    except BaseException:
        _end_group(p)                   # nobody reads it any more: it must not run on without its slot
        raise
    finally:
        with _procs_lock:
            _procs.discard(p)
    ms = int((time.time() - t0) * 1000)
    changed = _changed(before, _files_now(cwd) if before is not None else None)
    got = parse_output(out)
    with _checks_file:
        data = _read_checks(root)
        known = set(data.get("known") or [])
        fresh = [f for f in got["failures"] if f not in known]
        if baseline:
            data["known"] = got["failures"]
            known, fresh = set(got["failures"]), []
        data["command"] = cmd
        _write_checks(root, data)
    log = _keep_log(cwd, cid or "chk-" + uuid.uuid4().hex[:8], out)
    ok = code == 0 or (bool(got["failures"]) and not fresh)
    return {"type": "checks", "id": cid, "command": cmd, "ok": ok, "code": code, "ms": ms,
            "passed": got["passed"], "failed": got["failed"], "skipped": got["skipped"], "new": fresh[:40],
            "known": sorted(known & set(got["failures"]))[:40], "log": log,
            "changed": changed[:_CHANGED_SHOWN], "changed_n": len(changed),
            "tail": out[-1500:]}


_CHANGED_SHOWN = 10


def _describe_checks(ev: dict) -> str:
    """What the agent reads, in the tool's answer and in a verdict that comes later. bridge/sender.py rebuilds it
    from the event, so everything in it has to come from there."""
    bits = [f"{ev[k]} {k}" for k in ("passed", "failed", "skipped") if ev.get(k) is not None]
    head = ", ".join(bits) or f"exit code {ev['code']}"
    if ev["new"]:
        say = f"{head}. New failures:\n" + "\n".join(ev["new"])
    elif ev["known"]:
        say = f"{head}. All {len(ev['known'])} failures were already known, none are new."
    else:
        say = head + "."
    if names := ev.get("changed"):
        n = ev["changed_n"]
        more = f" and {n - len(names)} more" if n > len(names) else ""
        say += (f"\n{n} file{'' if n == 1 else 's'} changed while it ran: {', '.join(names)}{more}. "
                "This result may not describe the current files.")
    return f"`{ev['command']}`: {say}\nFull output: {ev['log']}\n\n{ev['tail'] if not ev['ok'] else ''}".strip()


class _GoingDown(Exception):
    pass


_RUNNER = re.compile(r"(?<![\w/.=-])(pytest|vitest|jest|playwright|tsc|eslint|ruff|mypy|pyflakes|go test|go vet|cargo test|swift test|"
                     r"npm|pnpm|yarn|make|gradle|mvn|dotnet test)(?![\w/.=-])")


def _checks_label(cmd: str) -> str:
    """What a check is, for the Butler's lists and events: the runners it names, never the command, which can
    hold a token or a path."""
    return ", ".join(list(dict.fromkeys(_RUNNER.findall(cmd)))[:3]) or "checks"


_QUEUED = {"": "hasn't started yet",
           "waiting": "is waiting for a free `tests` slot: its Butler limits how many checks run at once. Nothing runs yet, "
                      "and it starts by itself when its turn comes",
           "room": "is waiting until its wait_until says yes. Nothing runs yet, it holds no `tests` slot meanwhile, and it "
                   "starts by itself",
           "unreachable": "can't start yet: its Butler's machine, which keeps the `tests` limit, doesn't answer. It is asked "
                          "again for two minutes"}
_ROOM_MAX_S = 3600       # a check waits this long for its wait_until, its time in line not counted
_ROOM_TRY_S = 30
_QUEUED_S = 3.0          # a check in line is said so after this, not after the whole call


def _room(cmd: str, cwd: str):
    """run_checks' wait_until as check_slot's `ready`. Raises when the command can't run at all, or has said no
    for _ROOM_MAX_S."""
    noes = 0

    def ready() -> bool:
        nonlocal noes
        p = subprocess.Popen(cmd, shell=True, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.STDOUT, text=True, errors="replace", start_new_session=True)
        with _procs_lock:
            _procs.add(p)
        try:
            out, code = p.communicate(timeout=_ROOM_TRY_S)[0], p.returncode
        except subprocess.TimeoutExpired:
            out, code = f"no answer in {_ROOM_TRY_S} s", 124
        finally:
            _end_group(p)
            with _procs_lock:
                _procs.discard(p)
        if code == 0:
            return True
        noes += 1
        last = (out.strip().splitlines() or [f"exit code {code}"])[-1][:200]
        if code in (126, 127):
            raise RuntimeError(f"its wait_until can't run: {last}")
        if noes * butler_locks.ROOM_S >= _ROOM_MAX_S:
            raise RuntimeError(f"its wait_until said no for {_ROOM_MAX_S / 60:.0f} minutes, last: {last}")
        return False
    from bridge import butler_locks
    return ready


def _run_checks(s: dict, job, a: dict) -> dict:
    """One check, on a thread of its own, for as long as it takes: this call answers when it is over, or after a
    while with its id. Order, for a Butler's task (bridge/butler_locks.py), here or on a paired machine:
      on record (check_waits.start) -> a place in the Butler's `tests` line -> its slot -> wait_until says yes, or
      the slot goes to the next and it waits at its place without one -> began() and the
      process, as one step no cancel can split -> the verdict, once -> the slot, only when nothing of the
      process group is left.
    Without a Butler, or with no limit, the line is empty and nothing waits. Only what runs through this tool is
    limited: a test command in an agent's own shell isn't seen here."""
    from bridge import agent_caps, butler_locks, channel, check_waits, runner, state
    cwd, root = _cwd(s), chat_images.root_of(_cwd(s))
    if not root:
        return _text("This chat has no project folder.", error=True)
    data = _read_checks(root)
    cmd = str(a.get("command") or data.get("command") or detect_command(cwd) or "").strip()
    if not cmd:
        return _text("I can't tell how to test this project. Call again with `command`.", error=True)
    room = str(a.get("wait_until") or "").strip()
    agent = profiles.effective(s)["agent"]
    result: dict = {}
    broke: list = []
    cid = check_waits.start(s, cmd, getattr(job, "id", None))
    line: list = []                     # why it is held up, newest last
    moved, over = threading.Event(), threading.Event()      # it got in line, or it is over / it is over
    t_end = time.monotonic() + (_MCP_S if agent_caps.caps(agent)["block"] else 40)

    def in_line(why: str) -> None:
        line.append(why)
        check_waits.queued(cid, why)
        moved.set()

    def broken(e: Exception) -> None:
        print(f"[checks] {cid}: {e!r}", file=sys.stderr)
        broke.append(str(e) or type(e).__name__)

    def run(slot) -> None:
        def launch(start):
            def go():
                if line and state.shutting_down:
                    raise _GoingDown            # a slot came free because the bridge goes down
                if not check_waits.began(cid):
                    raise butler_locks.Cancelled("cancelled before it started")
                return start()
            got.append(slot.launch(go))
            return got[0]
        got: list = []
        since = time.monotonic()
        try:
            ev = _run_checks_now(s, job, cmd, root, a.get("baseline") is True, cwd, cid, launch)
            if ev["code"] and runner._stopping(ev["code"]):  # noqa: SLF001
                raise _GoingDown                # the bridge's own stop took it down
            result.update(ev)
            live = runner.live_job(s["id"])
            if live is not None:
                live.add(ev)
            else:
                channel._journal(s, ev)
        except _GoingDown:
            broke.append("")                    # no verdict, and boot says so
        except butler_locks.Cancelled:
            raise
        except Exception as e:  # noqa: BLE001 — said to the chat, or it would wait for nothing
            broken(e)
        over.set()
        moved.set()
        # Its verdict is out. What it left running still uses memory, so the slot stays with it. Under a limit it
        # may hold others up for as long as a check may run, then it is ended. With none it runs on, as ever.
        if got and slot.enforced and not _group_over(got[0], since + _CHECK_MAX_S) and slot.limited():
            _end_group(got[0])
            _group_over(got[0], float("inf"))

    def work():
        try:
            if not check_waits.wanted(cid):
                raise butler_locks.Cancelled("cancelled before it started")
            with butler_locks.check_slot(s["id"], cid, label=_checks_label(cmd), on_state=in_line,
                                         alive=lambda: check_waits.wanted(cid),
                                         ready=_room(room, cwd) if room else None) as slot:
                run(slot)
        except butler_locks.Cancelled:
            check_waits.unstarted(cid)          # its task was cancelled or closed: nothing ran, nobody is woken
            broke.append("")
            line.append("cancelled")
        except Exception as e:  # noqa: BLE001 — its Butler's machine unreachable, or no slot row
            broken(e)
        finally:
            over.set()
            moved.set()
    threading.Thread(target=work, daemon=True, name=f"checks-{cid}").start()
    moved.wait(max(0.0, t_end - time.monotonic()))
    if not over.is_set() and line:
        over.wait(min(_QUEUED_S, max(0.0, t_end - time.monotonic())))
    if not over.is_set() and not check_waits.wanted(cid):
        over.wait(max(0.0, t_end - time.monotonic()))       # it runs: the rest of the call is its
    if over.is_set():
        check_waits.answered(cid, "lost" if not result else "passed" if result["ok"] else "failed")
        if result:
            return _text(_describe_checks(result))
        return _text(f"`{cmd}` gave no verdict. " + ("It was cancelled before it started: nothing ran."
                     if "cancelled" in line else " ".join(broke)).strip(), error=True)
    check_waits.defer(cid)

    def report():
        over.wait()
        if result:
            check_waits.finish(cid, "passed" if result["ok"] else "failed", sender.CHECKS + _describe_checks(result))
        elif any(broke):
            check_waits.finish(cid, "lost", f"⧖ Your checks gave no verdict: `{cmd}` couldn't be run or read "
                                            f"({broke[0]}). It didn't pass or fail.")
    threading.Thread(target=report, daemon=True).start()
    how = _QUEUED.get(line[-1] if line else "") if check_waits.wanted(cid) else None
    return _text((f"`{cmd}` {how}. Its id is {cid}." if how else f"`{cmd}` is still running as {cid}.")
                 + " The result arrives as a message either way, so carry on if "
                 "there is more to do. If only this result is left, call wait_for (call_tool, server mystical) with "
                 f"{json.dumps({'kind': 'checks', 'checks': [cid], 'then': 'what you will do with it'})} and end your turn. "
                 "Anything you found, a risk or a question, say first.")


# ------- drive_page ------------------------------------------------------------------

def _drive(s: dict, job, a: dict) -> dict:
    node = shutil.which("node")
    if not node:
        return _text("Node isn't installed here, so there's no browser to drive.", error=True)
    url = str(a.get("url") or "")
    if not re.match(r"^https?://", url):
        return _text("url must be an absolute http(s) URL.", error=True)
    phone = a.get("viewport") == "phone"
    spec = {"url": url, "width": 390 if phone else 1280, "height": 844 if phone else 800, "mobile": phone,
            "scale": 2, "steps": a.get("steps") if isinstance(a.get("steps"), list) else []}
    d = tempfile.mkdtemp(prefix="mystical-drive-")
    try:
        path = os.path.join(d, "spec.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(spec, f)
        js = os.path.join(os.path.dirname(os.path.abspath(__file__)), "drive.mjs")
        try:
            p = subprocess.run([node, js, path, d], capture_output=True, text=True, timeout=_MCP_S)
        except subprocess.TimeoutExpired:
            return _text(f"The page took over {_MCP_S} s. Use wait_for for what it shows when ready, or fewer steps.", error=True)
        try:
            got = json.loads((p.stdout or "").strip().splitlines()[-1])
        except (ValueError, IndexError):
            return _text(f"The browser failed: {(p.stderr or p.stdout)[-400:]}", error=True)
        if got.get("error"):
            return _text(got["error"], error=True)
        lines = []
        for key, label in (("exceptions", "Exceptions"), ("console", "Console"), ("failed", "Failed requests"),
                           ("log", "Steps")):
            if got.get(key):
                lines.append(f"{label}:\n" + "\n".join(got[key][:20]))
        blocks = [{"type": "text", "text": "\n\n".join(lines) or "No console errors, exceptions or failed requests."}]
        import base64
        for sh in got.get("shots", [])[-4:]:
            with open(sh["path"], "rb") as f:
                blocks += [{"type": "text", "text": f"Screenshot: {sh['label']}"},
                           {"type": "image", "data": base64.b64encode(f.read()).decode(), "mimeType": "image/png"}]
        return {"content": blocks}
    finally:
        shutil.rmtree(d, ignore_errors=True)


# ------- report -------------------------------------------------------------------------

def _report(s: dict, job, a: dict) -> dict:
    root = chat_images.root_of(_cwd(s))
    raw = str(a.get("path") or "")
    path = os.path.realpath(raw if os.path.isabs(raw) else os.path.join(_cwd(s), raw))
    if not root or not (path.startswith(os.path.realpath(root) + os.sep)
                        or path.startswith(os.path.realpath(_cwd(s)) + os.sep)):
        return _text("The report has to be a file in this project.", error=True)
    if not os.path.isfile(path) or not path.endswith((".md", ".markdown", ".txt")):
        return _text(f"No Markdown file at {raw}.", error=True)
    if job is None:
        return _text("No turn is running to show this in.", error=True)
    card = {"type": "report", "path": os.path.relpath(path, root), "title": str(a.get("title"))[:200],
            "summary": str(a.get("summary") or "")[:600], "bytes": os.path.getsize(path)}
    # A task's worktree can disappear before its owner opens Updates. Preserve
    # the user-facing report at presentation time, never read paths from events.
    from bridge import butler
    if card["bytes"] <= 256 * 1024 and (butler.task_of(s.get("id")) or (s.get("origin") or "").startswith("node:")):
        try:
            with open(path, encoding="utf-8") as f:
                card["snapshot"] = f.read(256 * 1024)
        except (OSError, UnicodeError):
            pass
    job.add(card)
    return _text("It's in the chat as a card.")


# ------- memory -------------------------------------------------------------------------

def _search(s: dict, job, a: dict) -> dict:
    from bridge import chat_search
    rows = chat_search.search(s["chat_id"], str(a.get("query") or ""),
                              project=s.get("project") if a.get("project_only") else None, exclude=s["id"])
    if not rows:
        return _text("Nothing matches.")
    return _text("\n\n".join(f"{r['title']} ({r['project']}, id {r['session_id'][:12]})\n{r['snippet']}" for r in rows))


def _read_chat(s: dict, job, a: dict) -> dict:
    want = str(a.get("id") or "")
    if len(want) < 6:
        return _text("Give the id search_chats showed.", error=True)
    rows = [r for r in store.list_sessions_all(s["chat_id"], include_archived=True, max_age_secs=None)
            if r["id"].startswith(want)]
    if not rows:
        return _text("No chat has that id.", error=True)
    turns = store.turns_of(rows[0]["id"])[-min(int(a.get("last") or 10), 50):]
    blocks = [handoff._turn_block(rows[0], t, tools=False) + _asked(rows[0], t) for t in turns]
    return _text(f"{rows[0].get('title')}\n\n" + "\n\n".join(b for b in blocks if b)[:40000])


def _message_chat(s: dict, job, a: dict) -> dict:
    """Queue `text` as the other chat's next turn, the way the queue route does for
    you, tagged with this chat's name so its transcript says who sent it."""
    want, body = str(a.get("id") or ""), str(a.get("text") or "").strip()
    if len(want) < 6 or not body:
        return _text("Give the id search_chats showed and the text to send.", error=True)
    rows = [r for r in store.list_sessions_all(s["chat_id"], include_archived=False, max_age_secs=None)
            if r["id"].startswith(want) and r["id"] != s["id"]]
    if not rows:
        return _text("No other open chat has that id.", error=True)
    from bridge import queue_manager, run_target  # local import: heavy module
    o = rows[0]
    try:        # from a paired device's held message: that chat's turn is held too, or it doesn't leave
        cause = run_target.pass_on(run_target.held_by(store.running_turn_id(s["id"])), o)
    except run_target.Refused as e:
        return _text(str(e), error=True)
    msg = f"[from the chat \"{s.get('title') or s['id'][:8]}\"] {body}"
    queue_manager.enqueue(o["id"], text=msg, prompt=msg, images=[], model=None, effort=None,
                          permission_mode=None, width=None, sel=[], surface="carry-on",
                          chat_id=s["chat_id"], project=o.get("project") or "", sent_by="mystical:chat", cause=cause,
                          sent_why=f"the chat \"{s.get('title') or s['id'][:8]}\" sent it with send_message")
    return _text(f"Queued in \"{o.get('title')}\": it runs as that chat's next turn.")


def _asked(s: dict, t: dict) -> str:
    """What a turn ran with and the cards it raised. Why a session asked is recorded only
    in these events (the CLI transcript keeps no cards); handoff prompts leave it out."""
    lines = [f"- ran with mode {t.get('permission_mode') or 'unrecorded'}, model {t.get('model') or 'unrecorded'}"]
    for e in store.events_of_turn(s["id"], t["id"]):
        if e["type"] == "permission":
            lines.append(f"- asked to allow {e.get('tool_name')}: {str(e.get('summary') or '')[:160]}")
        elif e["type"] == "question":
            lines.append(f"- asked: {str(((e.get('questions') or [{}])[0]).get('question') or '')[:200]}")
    return "\n" + "\n".join(lines)


# ------- waiting -------------------------------------------------------------------------

def _wait_for(s: dict, job, a: dict) -> dict:
    from bridge import check_waits, timed_waits
    if a.get("kind") == "checks":
        said = check_waits.add(s, a)
        if check_waits.pending(s["id"]):
            timed_waits.drop(s["id"])       # one wait at a time: the last one asked for
        return _text(said)
    said = timed_waits.add(s, a)
    if timed_waits.pending(s["id"]):
        check_waits.drop(s["id"])
    return _text(said)


def _wait_session(s: dict, job, a: dict) -> dict:
    from bridge import waits
    return _text(waits.add(s["chat_id"], s["id"], str(a.get("session") or ""), str(a.get("then") or "")))


def _notify(s: dict, job, a: dict) -> dict:
    from bridge import runner
    title = " ".join(str(a.get("title") or "").split())[:200]
    if not title:
        return _text("Give it a title.", error=True)
    runner._notify(s["chat_id"], f"📣 {title} — {runner._session_label(s['id'])}",
                   runner._session_kb(s["chat_id"], s["id"], "Open"), kind="agent_note", sid=s["id"],
                   body=str(a.get("body") or "")[:1000], always=True)
    return _text("Sent.")


def _logs(s: dict, job, a: dict) -> dict:
    lines = devserver.log_tail(min(int(a.get("lines") or 100), 500), _cwd(s))
    return _text("\n".join(str(x) for x in lines) or "No dev server output yet.")


def _usage(s: dict, job, a: dict) -> dict:
    from bridge import accounts, agent_caps, usage
    eff = profiles.effective(s)
    if not agent_caps.caps(eff["agent"])["usage"]:
        return _text(f"{handoff.label(eff['agent'])} doesn't report its usage to Mystical, so this can't say.")
    if eff["agent"] != profiles.CLAUDE:
        # An agent's own reading, from its last turn (Codex's account/rateLimits).
        from bridge import acp_agents
        got = acp_agents.usage_of(eff["agent"], eff["account"])
        return _text(json.dumps(got)[:2000] if got else
                     f"{handoff.label(eff['agent'])} hasn't reported its usage yet: it does after a turn.")
    try:
        slot = profiles.claude_slot(eff) or accounts.DEFAULT_SLOT
        data = usage.get_usage(accounts.credentials_path(slot)) if hasattr(accounts, "credentials_path") else usage.get_usage()
    except Exception as e:  # noqa: BLE001 - a read
        return _text(f"Couldn't read usage: {e}")
    return _text(json.dumps(data)[:2000])


# ------- secrets -------------------------------------------------------------------------

def write_secret(cwd: str, name: str, value: str) -> "str | None":
    """Put NAME=value in this project's .env. Returns a refusal, or None. Only into a file
    git ignores: a key must not land somewhere a commit would take it. A value can't hold
    a newline, so it can't add a second variable."""
    if not _SECRET_NAME.match(name or ""):
        return "That name isn't a valid variable name."
    if "\n" in value or "\r" in value or "\0" in value or not value:
        return "That value can't be stored on one line."
    path = os.path.join(cwd, ".env")
    git = subprocess.run(["git", "-C", cwd, "rev-parse", "--is-inside-work-tree"], capture_output=True, text=True)
    if git.returncode == 0:
        ignored = subprocess.run(["git", "-C", cwd, "check-ignore", "-q", ".env"], capture_output=True)
        if ignored.returncode != 0:
            return ".env isn't ignored by git here, so a key saved there could get committed."
    quoted = '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'
    lines = []
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except OSError:
        pass
    lines = [ln for ln in lines if not re.match(rf"^\s*(export\s+)?{re.escape(name)}\s*=", ln)]
    lines.append(f"{name}={quoted}")
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    os.replace(tmp, path)
    return None


_secret_cards: dict = {}


def _request_secret(s: dict, job, a: dict) -> dict:
    from bridge import gateway
    name = str(a.get("name") or "").strip()
    if not _SECRET_NAME.match(name):
        return _text("name must look like STRIPE_KEY.", error=True)
    if job is None:
        return _text("No turn is running to ask from.", error=True)
    cwd = _cwd(s)
    why = " ".join(str(a.get("why") or "").split())[:300]

    def on_answer(answers: list) -> str:
        said = next((x.get("value") for x in answers if isinstance(x, dict) and "value" in x), None)
        if not said:
            return False, f"The user didn't give {name}. Carry on without it, or say what you need."
        refused = write_secret(cwd, name, str(said))
        if refused:
            return False, refused
        return True, (f"{name} is saved in .env for this project. It didn't pass through the chat; "
                      "read it from the environment or the file when your code runs.")
    return gateway.card_of_kind(job, s, "secret", {"name": name, "why": why}, on_answer,
                                f"Mystical needs {name}: {why}")


# ------- agent parity ---------------------------------------------------------------------

def _screenshot(s: dict, job, a: dict) -> dict:
    import base64
    from bridge import screenshot
    url = str(a.get("url") or "")
    if not re.match(r"^https?://", url):
        return _text("url must be an absolute http(s) URL.", error=True)
    try:
        png = screenshot.capture(url, min(int(a.get("width") or 1200), 1600), min(int(a.get("height") or 900), 1600))
    except Exception as e:  # noqa: BLE001 - chrome missing, timeout
        return _text(f"Screenshot failed: {e}", error=True)
    return {"content": [{"type": "text", "text": f"Screenshot of {url}:"},
                        {"type": "image", "data": base64.b64encode(png).decode(), "mimeType": "image/png"}]}


def _record(s: dict, job, a: dict) -> dict:
    import base64
    from bridge import record
    url = str(a.get("url") or "")
    if not re.match(r"^https?://", url):
        return _text("url must be an absolute http(s) URL.", error=True)
    try:
        path, still, _chapters = record.capture(url, min(int(a.get("seconds") or 8), 30))
    except Exception as e:  # noqa: BLE001
        return _text(f"Recording failed: {e}", error=True)
    res = _figure(s, job, [path], a.get("caption") or f"Recording of {url}", "shown")
    if still:
        with open(still, "rb") as f:
            res["content"].append({"type": "image", "data": base64.b64encode(f.read()).decode(),
                                   "mimeType": "image/jpeg"})
    return res


_FUNCS = {
    "show_image": _show_image, "show_data": _show_data, "show_diff": _show_diff, "show_design": _show_design, "open_site": _open_site, "browser": _browser, "docs_outline": _docs_outline, "doc_page": _doc_page, "read_docs": _read_docs, "offer_review": _offer_review, "design_context": _design_context,
    "inspect_ui": _inspect_ui, "critique_design": _critique_design, "grab_style": _grab_style, "compare_images": _compare, "run_checks": _run_checks, "drive_page": _drive,
    "show_report": _report, "search_chats": _search, "read_chat": _read_chat, "message_chat": _message_chat, "wait_for": _wait_for,
    "wait_for_session": _wait_session, "notify_me": _notify, "server_logs": _logs, "usage_left": _usage,
    "request_secret": _request_secret, "screenshot": _screenshot, "record": _record,
}
