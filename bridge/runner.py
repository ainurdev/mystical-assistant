"""Claude Code runner.

Two entry points share the same auth/session/permission setup:
  - run_blocking()  -> one-shot JSON result (internal one-shots: titles, cards, digests)
  - start_streaming_job() -> a Job whose events stream in live (every surface's turns:
    Mini App, dashboard, and the bot chat through bridge/tglive.py)

Each run claims its session's slot in state's per-session run registry, so two
turns never hit the same Claude session at once, but different sessions run
concurrently.

A session whose profile names another agent runs its turn through AcpJob and
bridge/acp.py instead of a claude child: same events, cards, Stop and
watchdog, its own session id in sessions.agent_session_id, and none of the
Claude-only paths (steer, auto-resume, the bot's blocking run).
"""

import base64
import json
import mimetypes
import os
import queue
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid

from bridge import (accounts, acp, acp_agents, agents, aifeatures, askcmd, cardbind, chat_images, check_waits, cmdexplain, config, devserver,
                    experimental, git, inspector, integrations, ladder, limits, machine,
                    native_activity, notices, outputstyles, paths, profiles, pubsub, qshort, relevance, reports, retro_hold, run_target,
                    savers, sender, state,
                    store, team, tgask, tgtopics, transcript_jsonl, transcript_page, ux_mcp, waits)
from bridge.browser import rel, within_base
from bridge.telegram import panel_kb, send


# ---------------------------------------------------------------------------
# Journaling: persist + publish run events OFF the hot stdout loop
# ---------------------------------------------------------------------------

_journal_q: "queue.Queue[tuple]" = queue.Queue()
_journal_thread: threading.Thread | None = None
_journal_lock = threading.Lock()


def _journal_one(item: tuple) -> None:
    session_id, turn_id, ev = item
    if session_id is None:                       # journal_then's callback
        try:
            ev()
        except Exception as e:  # noqa: BLE001
            print(f"[journal] callback failed: {e!r}", file=sys.stderr)
        return
    try:
        seq = store.append_event(session_id, turn_id, ev)
        pubsub.publish(f"session:{session_id}", {**ev, "seq": seq})
    except Exception as e:  # noqa: BLE001  (never let journaling break a run)
        print(f"[journal] dropped event for session {session_id}: {e}", file=sys.stderr)


def _journal_worker() -> None:
    while True:
        _journal_one(_journal_q.get())


def _stored() -> None:
    """Wait until everything said so far is stored. Never from the journal's own thread."""
    try:
        _drain_journal()
    except TimeoutError:
        print("[journal] still behind after 5 s: a turn is marked ended before all it said is stored", file=sys.stderr)


def _ensure_journal_thread() -> None:
    global _journal_thread
    with _journal_lock:
        if _journal_thread is None:
            _journal_thread = threading.Thread(target=_journal_worker, daemon=True)
            _journal_thread.start()


def journal_then(fn) -> None:
    """Run `fn` on the journal thread once every event queued before it is written:
    a remote turn's cursor (bridge/node_run.py) is saved only past events that are in
    the store, so a reattach after a restart neither skips nor repeats any."""
    _journal_q.put((None, None, fn))


def _drain_journal() -> None:
    """Synchronously process any queued journal items (used by tests)."""
    if _journal_thread is not None and _journal_thread.is_alive():
        # A second reader could clear a follow cursor before the first saves it.
        # Wait behind all outstanding writes on the real reader when one exists.
        drained = threading.Event()
        journal_then(drained.set)
        if not drained.wait(5):
            raise TimeoutError("The journal didn't drain")
        return
    while True:
        try:
            item = _journal_q.get_nowait()
        except queue.Empty:
            return
        _journal_one(item)


# Agent (ACP) sessions get this on their first prompt; ACP has no system prompt.
_MYSTICAL_NOTE = (
    "Files this project needs for Mystical but git should never see — "
    "screenshots, recordings, scratch scripts, drafts, reports — go in "
    ".mystical/ in the project root. It ignores itself "
    "(.mystical/.gitignore is `*`), so never add .mystical to the project's "
    ".gitignore and never commit anything from it. Screenshots go in "
    ".mystical/screenshots/<YYYY-MM-DD>/<topic>/: today's date, then one short folder "
    "per task; give that path as the file name (the Playwright MCP's unnamed files "
    "already land in the day's folder). Never commit a screenshot to the repo, not even "
    "for a PR description, unless the user asks for it. A project's visual-test "
    "baselines are test files, not screenshots: they stay where its tests read them.")

_LOG_NOTE = (
    "To run this project (dev server, `npm run dev`, anything long-lived the "
    "human will look at), use the Run tool — not Bash. The bridge owns what Run "
    "starts, so it outlives the turn and the human can follow its port and logs "
    "in the dashboard; a background Bash process is invisible to them. A "
    "background Bash command or monitor still running when you answer keeps "
    "this chat waiting: you are woken when it finishes, and it is stopped after "
    "2 hours with nothing finishing. The dev server's "
    f"output is also logged to {devserver.DEV_LOG_REL} in the project root — "
    "read that file (e.g. tail it) to inspect dev-server logs.\n\n"
    + _MYSTICAL_NOTE)

# A failed push stays failed in its session: retried, a denied one reads as a
# bypass to the permission check. A new session on the branch starts from the
# human's own ask — the dashboard's push buttons open one, git's message drafted.
_PUSH_NOTE = (
    "If a git push is denied (a permission check refuses it) or rejected (the "
    "remote refuses it), don't retry it and don't route around it with another "
    "command, tool or API. Say what failed, in git's words, and suggest the "
    "human handle it in a new session on that branch: Mystical's dashboard "
    "opens one from its push buttons, with the failure as an unsent draft.")

# bridge/gitlevel.py: the level is enforced by a hook and git's own hooks; this says so,
# so the model neither tries nor fights a refusal. Byte-stable: the level itself changes
# mid-chat and is read live by the hooks, never written into the cached prompt.
_GIT_LEVEL_NOTE = (
    "Mystical sets a git level for each chat: OFF (you don't commit or push), ASK (a commit "
    "or push puts an Allow/Deny card in front of the user first), COMMIT (commits go "
    "through, a push asks) or PUSH. It is enforced on your commands and in git's hooks. "
    "It covers commits and pushes only: switching branches, creating branches and worktrees, "
    "fetching, pulling and stashing are yours to do whenever the task needs them, whatever the "
    "level, as long as no uncommitted work is lost on the way. "
    "It replaces any standing rule against committing for this chat, but it is a ceiling, "
    "not a reason: commit or push only when the user or the task calls for it. If one is "
    "refused, don't retry it or route around it (no --no-verify, no other tool); leave "
    "the change in the working tree and say so.")

# bridge/selfguard.py refuses a kill aimed at the bridge; this says whose the ports
# are, so a chat neither starts a server on one nor "frees" it. Byte-stable: the ports
# are read once at boot.
_SELF_NOTE = (
    f"Ports {config.MINIAPP_PORT}, {config.DASH_PORT} and {config.LANDING_PORT} on this machine are "
    "Mystical's own, the app this chat runs in. Don't start a server on them, and before "
    "you kill by port (`lsof -ti:PORT | xargs kill`, kill-port) look at what holds each "
    "port: stop only the processes you started, by their own PID. A kill that would take "
    "Mystical down is refused.")

# Every run is told to ask the UX knowledge base before settling a UI question, and
# to feed it after research or a pick (bridge/ux_mcp.py): the way to need Mobbin less.
_UX_NOTE = (
    "Before you settle a UI or UX question (a layout, a component, a link or button "
    "style, the words on a control), call mcp__mystical-ux__SearchUx (a deferred tool: "
    "load it with ToolSearch first). It holds what earlier sessions learned: patterns "
    "with a verdict, rules, real-app screens and the user's past picks, and every past "
    "Mobbin search. Open Mobbin only when it finds nothing that answers the question. "
    "After Mobbin or guideline research, and after the user picks a design option, call "
    "RecordUx so the next session finds the answer there.")

# Told to every interactive run of a session whose repo is on a Rivendell task
# board (_rivendell_note_for): the work gets a task, the task's key rides the
# branch and the PR, and Rivendell links the PR by that key on its own. The ask
# waits for the push (docs/superpowers/specs/rivendell-task-check.md): a card at
# the start stopped the turn before any work while you were away, and its title
# was a guess from one line. The card's shape is fixed here because the
# dashboard dresses a "Task" card (QuestionCard) and the bridge reads its answer
# (taskcheck.answer_state); _push_gate holds a push that skipped it.
_RIVENDELL_NOTE = (
    "This repo's work is tracked on a Rivendell task board. Before you change code for a "
    "piece of work, call mcp__goals__ListRivendellTasks (a deferred tool: load it with "
    "ToolSearch first). If an open task covers the work, carry its key without asking: in "
    "the name of a branch you create, in the repo's own branch style (e.g. "
    "fix/NRA-61-login-redirect), in your commit messages, and in the PR title, which is how "
    "Rivendell links the PR. If none covers it, don't ask yet: do the work. Ask once, right "
    "before the first git push or gh pr create of work that carries no key, with one "
    "AskUserQuestion card whose header is \"Task\". Its question says that nothing open on "
    "<board> ▸ <list> (as the tool reports them) covers this push and asks whether to track it "
    "as a task, then on a second line: ⎇ <branch> · <n> commits · <git diff --shortstat of "
    "what the push sends>. Its options, the one you recommend first with \" (Recommended)\" at "
    "the end of its label: Create “<a title written from what the work did>” (description: "
    "New task in <list>, assigned to you. Its key goes in the branch and the PR title.); "
    "It's <KEY> <its title>, only for an open task that may cover it (description: The closest "
    "open task (<column>). Its key goes in the PR title.); Not a task (description: Push as "
    "is. This branch won't ask again.). Recommend Not a task for a tiny change (a version "
    "bump, a typo), the open task when it likely covers the work, and Create otherwise. On "
    "Create, call mcp__goals__CreateRivendellTask with that title. On Create or It's <KEY>, "
    "rename the branch to carry the key if it was never pushed (never rename a pushed one) "
    "and put the key in the PR title. On Not a task, push as is. A push that carries no key "
    "is held back once per branch until you have asked. Questions, reviews and research need "
    "no task.")


def _ensure_mystical(cwd: "str | None") -> None:
    """The note promises .mystical/; make it exist. Repos only, not every cwd."""
    if cwd and os.path.exists(os.path.join(cwd, ".git")):
        try:
            devserver.mystical_dir(cwd)
        except OSError:
            pass


def _graph_pack_for(chat_id: int, cwd: "str | None") -> str:
    """Graphify structure pack for injection. Best-effort: no graph, no module,
    any failure — empty string, never blocks a turn."""
    try:
        from bridge import graphmap
        return graphmap.graph_pack(cwd or state.project_dir(chat_id))
    except Exception:  # noqa: BLE001
        return ""


def _dream_pack_for(chat_id: int, cwd: "str | None") -> str:
    """The repo's nightly digest for injection (bridge/dream.py). Same contract
    as the graph pack: best-effort, empty on anything, never blocks a turn."""
    try:
        from bridge import dream
        return dream.pack(cwd or state.project_dir(chat_id))
    except Exception:  # noqa: BLE001
        return ""


def _graph_refresh_after_turn(chat_id: int, cwd: "str | None") -> None:
    """Keep an existing graph fresh after a successful turn (fire-and-forget;
    refresh_async no-ops for projects that were never mapped)."""
    try:
        from bridge import graphmap
        graphmap.refresh_async(cwd or state.project_dir(chat_id))
    except Exception:  # noqa: BLE001
        pass


# Told to every run while the AI BROWSER is hidden: the MCPs are headless by
# flag, but a run can still `open` a URL or launch its own headed Chrome from
# Bash, and that window lands in front of the user.
_HIDDEN_BROWSER_NOTE = (
    "Browser work is hidden here: the Playwright and chrome-devtools MCP servers run "
    "headless (SETTINGS → SYSTEM → BROWSER). Never open a visible browser on this "
    "machine — no `open <url>`, no headed launches; the user is working in front of it.")

_CHROME_NOTE = (
    "Claude in Chrome is on: the claude-in-chrome tools work in the user's own Chrome, "
    "signed in where they are. Use them when a task needs a real logged-in browser, in "
    "tabs you open yourself; leave the user's tabs alone. They are not covered by the "
    "no-visible-browser rule. If they report not connected, Chrome is closed or its "
    "extension is signed in to another account than this run's: say so once instead of "
    "retrying. When a page needs the human (a login, CAPTCHA or 2FA), ask them rather "
    "than wait.")

# Told to every run while the AI tab's GRILL AS CARDS switch is on: ASK_SYSTEM_PROMPT's
# "one decision, not an interrogation" fights a grilling skill's rounds of questions,
# and a round of taps suits a phone. Constant text, so the appended prompt stays
# byte-identical from turn to turn (see _compose_system_prompt).
_GRILL_NOTE = (
    "When a grilling skill runs (grill-with-docs, grill-me, grilling), ask each round as "
    "one AskUserQuestion card: up to 4 questions, your recommended answer first, worded "
    "so yes takes it.")


_SPIN_NOTE = (
    "When your work turns up work this chat isn't doing, like issues for other projects or a list of separate items, offer "
    "it with spin_off from the mystical MCP server as your last step: one row per item, or per cause when several share "
    "one, each with why it matters. The user starts each in its own session from the card. Lead your reply with one line "
    "and don't list them again.")

_EXPERIMENTAL_NOTE = (
    "To run a project's tests, lint or typecheck, call run_checks from the mystical MCP server, not Bash: it gives the "
    "exit status and which failures are new. In a repo with several projects, pass `command`, like "
    "`cd apps/apex/src && go test ./...`.\n\n"
    "To check a page in a browser, call drive_page instead of writing a Playwright or Puppeteer script: it clicks and "
    "types, and gives back screenshots and console errors.\n\n"
    "Keep .mystical/ tidy: .mystical/scratch/ for throwaway scripts and probes, .mystical/docs/ for reports and "
    "Markdown written to be read, .mystical/drafts/ for design drafts and mockups. .mystical/images/ holds the "
    "pictures in the user's messages: leave it alone.\n\n"
    "To show the user a picture as proof, call show_image from the mystical MCP server with a one-line caption "
    "saying what it proves, or compare_images for a before and after. A picture you only read to check something "
    "stays in your work log, out of their way. find_tools lists the rest of the mystical tools.\n\n"
    "Whatever you're talking about, when you'd write a list of numbers or a table, like coverage by folder or a "
    "comparison, call show_data from the mystical MCP server instead: it draws a live chart, sheet with progress "
    "bars, kanban board, flowchart or timeline in the chat. Keep your reply to what stands out. When you explain code "
    "or a change, call show_diff instead of pasting a code block: it draws the diff or the code with your comments on "
    "the lines they're about.\n\n"
    "For UI you design, read design_context (find_tools), then call show_design from the mystical MCP server: the user "
    "sees it live and can point, draw and comment on it. If the request is open, show three rough directions first and "
    "ask which way to go. inspect_ui and critique_design are there for checking a design. When the user asks to run the app and "
    "work on it together, start its dev server and call show_design with pages [{name, url}]: they can point at the real app.\n\n"
    "A project may have generated docs: read_docs (find_tools) lists them, and where they disagree with the code, trust the code.\n\n"
    "The project's work list is in the user's right sidebar: read or change it with work_list from the mystical MCP server when "
    "they ask, filling it from whatever they name. Only they start a task: its Start in the Work panel opens the task's own session. "
    "For work in several steps, keep your plan with chat_plan: set it before you start and mark steps as you go. The user sees it "
    "beside the work list and may change it, which reaches you as a message.\n\n"
    f"{_SPIN_NOTE}\n\n"
    "If you think a feature is complex enough to warrant a review loop, ask the user with offer_review from the mystical MCP "
    "server as your last step: they get a Start review button after your final answer. If it isn't, or it's reasonably "
    "tested and just needs a check, go ahead normally.")


_SESSION_DENIED = ("Workflow", "ReportFindings")


def _compose_system_prompt(graph: str = "", rivendell: str = "", paths_pack: str = "",
                           chrome: bool = False, butler: bool = False) -> str:
    """ASK prompt + the dev-log and push notes (+ the Rivendell note for a
    session that gets it), then the nightly digest.

    Ordering does NOT protect the cache: the whole string lands in
    --append-system-prompt, which sits after the last cache breakpoint, so any
    change re-writes all of it. What protects the cache is only sending the
    volatile packs once per session — see _base_cmd."""
    # With the switch on: where things go, and the tools for showing proof. One cache rewrite
    # when it's turned on, then as byte-stable as the rest.
    extra = _EXPERIMENTAL_NOTE if experimental.enabled() else ""
    if butler:   # its own project's found work is a recommendation, never a spin-off (bridge/butler_recs.py)
        from bridge import prompt_pack
        extra = extra.replace(_SPIN_NOTE, prompt_pack.BUTLER_FOUND)
    parts = [p for p in (config.ASK_SYSTEM_PROMPT.strip(), qshort.NOTE, _LOG_NOTE, _PUSH_NOTE, _GIT_LEVEL_NOTE, _SELF_NOTE,
                         _UX_NOTE, extra,
                         _HIDDEN_BROWSER_NOTE if config.AI_BROWSER_HEADLESS else "",
                         _CHROME_NOTE if chrome else "",
                         _GRILL_NOTE if aifeatures.enabled("grillcards") else "",
                         rivendell, paths_pack, graph.strip()) if p]
    if butler:
        # bridge/butler.py: a chat that manages the others. Its own line, last, so the
        # rest of the prompt stays byte-identical to an ordinary chat's up to it.
        from bridge import butler as _butler
        parts.append(_butler.NOTE)
    return "\n\n".join(parts)


# Claude session id -> the packs its first turn got, re-sent unchanged on every
# later turn. Every turn, because Claude Code re-renders the appended prompt from
# the current turn's flags when a conversation compacts (--system-prompt-snapshot):
# a pack sent on turn 1 only was gone from the system prompt after the first
# compaction (seen in a real transcript, 2026-10-29). Unchanged, because the packs
# are rebuilt from live state, and on a CLI without the snapshot a rebuilt pack
# changes --append-system-prompt and invalidates the cached prefix (measured: one
# added pack line moved ~11k tokens from cache_read to cache_create, a ~12x price
# step on that segment, and on a resumed session the invalidated span is the whole
# transcript). Bounded by sessions-since-boot.
_session_packs: dict[str, str] = {}

# claude session id -> whether its runs carry the Rivendell note, decided at the
# session's first run and kept: a board linked later, or a Rivendell that was
# down that moment, must not re-write a running session's appended prompt (the
# same cache cost as above). Bounded by sessions-since-boot, like the set above.
_rivendell_notes: dict[str, bool] = {}


def _rivendell_note_for(chat_id: int, claude_session_id: str, cwd: "str | None") -> str:
    """The Rivendell note for an interactive run of this session, or "". The
    RIVENDELL TASKS switch is read every run, since a switch applies to the next
    turn. Whether the repo is on a board is asked once (rivendell.on_board, at
    most 2 s) and kept. Rivendell's own runs never get the note: they run
    unattended, so nobody is there to answer its card."""
    if not aifeatures.enabled("rvtrack"):
        return ""
    if claude_session_id not in _rivendell_notes:
        try:
            from bridge import rivendell
            row = store.get_by_claude_session_id(claude_session_id) or {}
            _rivendell_notes[claude_session_id] = bool(
                not str(row.get("origin") or "").startswith("rivendell")
                and rivendell.on_board(cwd or state.project_dir(chat_id)))
        except Exception:  # noqa: BLE001 — the note never blocks a turn
            _rivendell_notes[claude_session_id] = False
    return _RIVENDELL_NOTE if _rivendell_notes[claude_session_id] else ""


def _push_gate(cwd: str) -> "dict | None":
    """--settings hooks for a run that carries the Rivendell note: bridge/taskcheck.py
    as a PreToolUse hook on Bash, which holds back a push from this repo that
    names no task, once per branch. Inline JSON: it holds paths and key prefixes,
    no secret. None when `cwd` isn't in a git repo, since there is nothing to gate."""
    from bridge import rivendell, taskcheck
    try:
        home = taskcheck.repo_id(cwd)
        prefixes = ",".join(rivendell.key_prefixes(cwd)) if home else ""
    except Exception:  # noqa: BLE001 — the gate never blocks a turn
        return None
    if not home:
        return None
    hook = " ".join(shlex.quote(a) for a in (
        sys.executable, "-I", os.path.join(_REPO_ROOT, "bridge", "taskcheck.py"), home, prefixes))
    return {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": hook}]}]}


def _git_level_hook(session: str, project: str) -> dict:
    """The PreToolUse row for bridge/gitlevel.py's Bash check on this chat."""
    hook = " ".join(shlex.quote(a) for a in (
        sys.executable, "-I", os.path.join(_REPO_ROOT, "bridge", "gitlevel.py"), "--hook", session or "", project or ""))
    return {"matcher": "Bash", "hooks": [{"type": "command", "command": hook}]}


def _git_level_of(store_session_id: "str | None") -> "tuple | None":
    """(session id, project) for a chat's git level, or None for a run that is no chat."""
    if not store_session_id:
        return None
    row = store.get_session(store_session_id) or {}
    return store_session_id, str(row.get("project") or "")


def _git_level_env(git_level: "tuple | None") -> dict:
    """bridge/gitlevel.py layer 2 for a Claude run: git's hooks, set for this process only."""
    if not git_level:
        return {}
    try:
        from bridge import pushgate
        return pushgate.git_level_env(*git_level)
    except Exception as e:  # noqa: BLE001 - the gate never blocks a turn
        print(f"[runner] git level: {e!r}", file=sys.stderr)
        return {}


def _one_settings(cmd: list[str]) -> list[str]:
    """claude keeps only the last --settings it is given, so every one a run
    collects (the Stop hook, a push gate, the bot's EXTRA_CLAUDE_ARGS in extra_args)
    goes in as one: objects merged key by key, lists joined."""
    def merge(a, b):
        if isinstance(a, dict) and isinstance(b, dict):
            return {**a, **{k: merge(a[k], v) if k in a else v for k, v in b.items()}}
        return a + b if isinstance(a, list) and isinstance(b, list) else b
    out, merged, i = [], None, 0
    while i < len(cmd):
        if cmd[i] == "--settings" and i + 1 < len(cmd):
            try:
                val = json.loads(cmd[i + 1])
            except ValueError:          # a settings *file*: not ours to fold, pass it on
                val = None
            if isinstance(val, dict):
                merged = val if merged is None else merge(merged, val)
                i += 2
                continue
        out.append(cmd[i])
        i += 1
    return out if merged is None else out + ["--settings", json.dumps(merged)]


# --- locked runs (start_streaming_job's locked) -------------------------------
# A Rivendell job made from what a client wrote: it needs tools, so it can't be a
# skip_pack run, but its text may try to steer the agent. It loses the outbound leg
# of the "lethal trifecta": no network (the sandbox's proxy refuses every host), no
# web tools, no MCP, and no secrets in its env. The bridge pushes for it afterwards.
# Checked on claude 2.1.341: under bypassPermissions the sandbox lets a request to a
# host outside allowedDomains through, under dontAsk it refuses it, so the mode is
# dontAsk and the tools it may use are allowed by name.

_LOCKED_DENIED_TOOLS = ("WebFetch", "WebSearch")
LOCKED_ON_AGENT = "A locked-down run needs Claude Code's sandbox, and this session runs another agent."
# Credentials, other sessions' transcripts and the bridge's own state (Rivendell tokens, bridge.db).
# The shell is denied all of home anyway; these stay denied even where _LOCKED_HOME_READS opens one up.
_SECRET_PATHS = ("~/.ssh", "~/.aws", "~/.config/gh", "~/.config/gcloud", "~/.docker", "~/.kube",
                 "~/.gnupg", "~/.netrc", "~/.npmrc", "~/.pypirc", "~/.git-credentials", "~/.claude.json",
                 "~/.claude", "~/.mystical/accounts", "~/.bridge_state",
                 # Logins kept inside the toolchain folders _LOCKED_HOME_READS opens.
                 "~/.config/git/credentials", "~/.gradle/gradle.properties", "~/.m2/settings.xml",
                 "~/.m2/settings-security.xml", "~/.cargo/credentials", "~/.cargo/credentials.toml",
                 "~/.gem/credentials", "~/.bundle/config", "~/.yarnrc", "~/.yarnrc.yml")
# What the sandboxed shell may still read in home: git's config and Mystical's commit hooks
# (bridge/gitlevel.py), and the toolchains and caches tests run from. Only the ones that exist.
_LOCKED_HOME_READS = ("~/.gitconfig", "~/.config/git", "~/.mystical/githooks", "~/.mystical/git-level.json",
                      "~/.nvm", "~/.volta", "~/.bun", "~/.deno", "~/.cargo", "~/.rustup", "~/.pyenv",
                      "~/.rbenv", "~/.asdf", "~/.local/bin", "~/.local/lib", "~/.cache", "~/Library/Caches",
                      "~/Library/Python", "~/.npm", "~/.pnpm-store", "~/Library/pnpm", "~/.yarn", "~/.gradle",
                      "~/.m2", "~/go", "~/.sdkman", "~/.dotnet", "~/.nuget", "~/.gem", "~/.bundle",
                      "~/.cocoapods", "~/Library/Developer")


def _abs_rule(path: str) -> str:
    """A permission rule's path for an absolute path: Claude Code reads one leading
    "/" as relative to the settings file, so an absolute one needs two."""
    return "/" + path


_ENV_WALK_SKIP = {".git", "node_modules", ".venv", "venv", "vendor", "Pods", "build", "dist", ".next", "target"}


def _env_files(cwd: str, limit: int = 20000) -> list:
    """The .env* files anywhere in the checkout (backend/.env too), skipping the
    folders that only hold dependencies and builds; at most `limit` folders looked at."""
    found, seen = [], 0
    for root, dirs, files in os.walk(cwd):
        dirs[:] = [d for d in dirs if d not in _ENV_WALK_SKIP]
        found += [os.path.join(root, f) for f in files if f.startswith(".env")]
        seen += 1
        if seen >= limit:
            break
    return found


def locked_settings(cwd: "str | None") -> dict:
    """The --settings of a locked run in `cwd` (start_streaming_job's locked).

    Two layers, because Claude Code's own tools run outside the sandbox. Its
    Read, Edit and Write may touch only the checkout (dontAsk refuses the rest);
    its shell runs in the sandbox, which may read nothing in home but
    _LOCKED_HOME_READS and the checkout, and nothing in BASE_PATH but the checkout.
    Both are kept off the checkout's own env files and off what the bridge's git
    runs afterwards (hooks, config)."""
    home = os.path.expanduser("~")
    cwd = os.path.realpath(cwd) if cwd else None
    secrets = [os.path.expanduser(p) for p in _SECRET_PATHS]
    secrets.append(os.path.dirname(os.path.abspath(config.BRIDGE_DB)))
    repo = os.path.realpath(_REPO_ROOT)
    if not (cwd and (cwd == repo or cwd.startswith(repo + os.sep))):
        secrets.append(repo)                           # its .env holds the bridge's tokens
    envs = _env_files(cwd) if cwd else []
    base = os.path.realpath(config.BASE_PATH) if config.BASE_PATH else None
    shell_denied = sorted(set([home] + ([base] if base else []) + secrets + envs))
    shell_allowed = sorted(set([os.path.expanduser(p) for p in _LOCKED_HOME_READS
                                if os.path.exists(os.path.expanduser(p))] + ([cwd] if cwd else [])))
    return {
        "disableAllHooks": True,                # no user, project or plugin hook runs outside the sandbox
        "sandbox": {
            "enabled": True,
            "failIfUnavailable": True,          # no sandbox on this machine: the run fails, never runs open
            "autoAllowBashIfSandboxed": True,
            "allowUnsandboxedCommands": False,  # no dangerouslyDisableSandbox way out
            "network": {"allowedDomains": []},
            "filesystem": {"denyRead": shell_denied, "allowRead": shell_allowed},
        },
        "permissions": {
            # Edit rules cover every editing tool; Read rules cover Glob and Grep.
            "allow": ["Bash", "Read(./**)", "Edit(./**)", "Glob", "Grep", "TodoWrite", "Task"],
            "deny": [r for p in secrets + envs for r in (f"Read({_abs_rule(p)}/**)", f"Read({_abs_rule(p)})")]
                    + ["Edit(.git/hooks/**)", "Edit(.git/config)",
                       "Edit(.husky/**)", "Edit(.githooks/**)", "Edit(.claude/**)", "Edit(.mcp.json)",
                       "Edit(CLAUDE.md)"]
                    + list(_LOCKED_DENIED_TOOLS),
        },
    }


# What a locked run's env keeps: the shell's basics, the login's profile (accounts.env_for)
# and the switches _run_env sets, by name. Everything else (tokens, keys, the bridge's own
# settings) stays out of reach of the commands it runs. That includes ANTHROPIC_API_KEY and
# CLAUDE_CODE_OAUTH_TOKEN: a machine that signs claude in through them can't run a locked job
# (it fails to sign in) rather than hand the shell its login. CLAUDE_CODE_SUBPROCESS_ENV_SCRUB
# would keep them from the shell only, but claude 2.1.341 then drops dontAsk for default,
# which asks a person about a network request instead of refusing it.
_LOCKED_ENV = {"PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "TERM", "LANG", "TZ",
               "CLAUDE_CONFIG_DIR", "ANTHROPIC_BASE_URL", "BASH_MAX_TIMEOUT_MS",
               "CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS", "CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS",
               "CLAUDE_CODE_RESUME_INTERRUPTED_TURN", "CLAUDE_CODE_QUESTION_PREVIEW_FORMAT"}


def _locked_env(env: dict) -> dict:
    """`env` cut down to _LOCKED_ENV and the locale's LC_*."""
    return {k: v for k, v in env.items() if k in _LOCKED_ENV or k.startswith("LC_")}


# --- ponytail (per-run code-minimalism intensity) ----------------------------
# The ponytail plugin's SessionStart hook reads PONYTAIL_DEFAULT_MODE from the
# child's env; absent means the plugin's own default (full). One env var is the
# whole integration — no tokens, no config writes, native sessions untouched.

_PONYTAIL_LEVELS = ("off", "lite", "full", "ultra")


def normalize_ponytail(level) -> "str | None":
    lv = str(level or "").strip().lower()
    return lv if lv in _PONYTAIL_LEVELS else None


def _run_env(ponytail: "str | None",
             account_slot: "int | None" = None, resume_cut: bool = False) -> dict:
    """Env for the claude subprocess: the inherited env plus a run's ponytail
    intensity and Claude account. The account arrives as CLAUDE_CONFIG_DIR,
    which is the whole multi-account mechanism -- every turn is still the
    official binary, just pointed at one login's profile."""
    over = accounts.env_for(account_slot)
    # Once a turn's result is out, -p waits for its background agents only 10
    # min, then kills them mid-work and exits -- the report they were running
    # for never arrives. Without the ceiling it also waits forever for a
    # background shell (a dev server): _watchdog ends those turns.
    over["CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS"] = "0"
    # How long one foreground Bash call may run. At the CLI's own 10 min it moves
    # the command to the background, where _watchdog ends it with the turn, and a
    # 7 to 10 minute test suite sat on that edge. Under RUN_TIMEOUT: the hang
    # watchdog counts a long call as silence.
    over["BASH_MAX_TIMEOUT_MS"] = str(max(600, config.RUN_TIMEOUT - 300) * 1000)
    # Opt in to system/session_state_changed (running | idle | requires_action):
    # the CLI's own word on whether a turn is done, where the bridge used to
    # guess from the turn row, the job and the transcript (Job.cli_state).
    over["CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS"] = "1"
    if resume_cut:
        # Only on boot recovery's run of a turn a restart cut: Claude Code then
        # continues that turn itself, with no prompt from us. Never on a normal
        # turn, where it could pick up a turn you stopped yourself.
        over["CLAUDE_CODE_RESUME_INTERRUPTED_TURN"] = "1"
    # The host flag that tells the model AskUserQuestion options can carry a
    # `preview`; under -p it's off unless set. The cards draw an option's
    # preview images as that option's pictures (_adopt_preview_images).
    over["CLAUDE_CODE_QUESTION_PREVIEW_FORMAT"] = "markdown"
    # Switched off in the AI tab, the level is not just skipped but overridden:
    # an absent PONYTAIL_DEFAULT_MODE means the plugin's own default (full), so
    # "off" is the only way to actually not get ponytail.
    if not aifeatures.enabled("ponytail"):
        over["PONYTAIL_DEFAULT_MODE"] = "off"
    elif ponytail:
        over["PONYTAIL_DEFAULT_MODE"] = ponytail
    # The graph pack sends the agent to run `graphify explain` itself; that run
    # inherits this env, so it stays code-only and unlogged like the bridge's own.
    # Ponytail's codebase map off, its rules on: the map was fixed context every
    # step of a turn re-read (the plugin's SessionStart hook reads PONYTAIL_MAP).
    over["PONYTAIL_MAP"] = "0"
    from bridge import graphmap
    over.update(graphmap.local_only_env())
    base = inspector.base_url()
    if base:
        # The inspector is a pass-through proxy in front of api.anthropic.com;
        # off (the default) this is None and the child talks to the API directly.
        over["ANTHROPIC_BASE_URL"] = base
    return {**os.environ, **over}


# ---------------------------------------------------------------------------
# Resolve the `claude` launcher without trusting the ambient PATH
# ---------------------------------------------------------------------------
# The bridge may be started from a context whose PATH omits ~/.local/bin — where
# Claude installs its launcher — e.g. systemd, cron, a non-login shell, or a
# nested agent. There, subprocess(["claude", ...]) raises FileNotFoundError and
# the turn dies with "claude not found on PATH". We resolve to an absolute path
# once (override -> PATH -> known install dirs) and re-resolve only if the cached
# path disappears (e.g. a self-update repointing the symlink).

_CLAUDE_FALLBACKS = (
    "~/.local/bin/claude",
    "~/.claude/local/claude",
)
_claude_bin: str | None = None


def claude_bin() -> str:
    """Absolute path to the `claude` launcher. Falls back to config.CLAUDE_BIN
    verbatim when nothing resolves, so the FileNotFoundError branch below can
    still surface the friendly 'not found on PATH' error."""
    global _claude_bin
    if _claude_bin and os.path.exists(_claude_bin):
        return _claude_bin
    name = config.CLAUDE_BIN
    if os.sep in name:                                   # explicit path override
        _claude_bin = os.path.expanduser(name)
        return _claude_bin
    found = shutil.which(name)
    if not found:
        for cand in _CLAUDE_FALLBACKS:
            cand = os.path.expanduser(cand)
            if os.access(cand, os.X_OK):
                found = cand
                break
    _claude_bin = found or name
    return _claude_bin


_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# The servers _mcp_config declares itself; no other server may take these names.
OWN_MCP = ("goals", "verify", "mystical-ux", "mystical", "computer")


def _mcp_config(claude_session_id: str, extra: "dict | None" = None,
                gateway: "dict | None" = None, computer: "str | None" = None) -> str:
    """Path to the --mcp-config file for the bridge's own tool servers, plus any
    external servers this session left switched on. PYTHONPATH pins the repo root
    so `-m bridge.*` imports regardless of the run's cwd. Ours go in last: a
    user server named `goals` must not shadow the goal tools.

    A file, not the inline JSON it used to be: it carries the dashboard token and
    whatever the external servers authenticate with (a GitHub PAT or a Rivendell
    bearer in a header, a Railway key in an env block), and argv is
    world-readable (`ps`, /proc/<pid>/cmdline) where a 0600 file in a 0700 dir
    is the user's alone. One fresh dir per call, so concurrent runs never share
    a file; _run_streaming removes it once the child that read it is gone."""
    env = {"PYTHONPATH": _REPO_ROOT,
           "MYSTICAL_CLAUDE_SESSION_ID": claude_session_id,
           # The Run tool starts dev servers in the *bridge* process (its registry
           # is module state there), so it calls back over the dashboard's own
           # localhost API — same token any browser tab uses.
           "MYSTICAL_DASH": f"http://127.0.0.1:{config.DASH_PORT}",
           "MYSTICAL_DASH_TOKEN": config.DASH_TOKEN}
    d = tempfile.mkdtemp(prefix="mystical-mcp-")
    path = os.path.join(d, "mcp.json")
    try:
        # O_EXCL: created here at 0600, never written through something already there.
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump({"mcpServers": {
                **(extra or {}),
                "goals": {"command": sys.executable,
                          "args": ["-m", "bridge.goal_mcp"], "env": env},
                "verify": {"command": sys.executable,
                           "args": ["-m", "bridge.verify_mcp"], "env": env},
                "mystical-ux": {"command": sys.executable,
                                "args": ["-m", "bridge.ux_mcp"], "env": env},
                **({"mystical": gateway} if gateway else {}),    # bridge/gateway.py
                # bridge/computer.py, for a chat that switched it on. Its session is the
                # store's id: the claude id above is the source's on a duplicated chat's first turn.
                **({"computer": {"command": sys.executable, "args": ["-m", "bridge.computer_mcp"],
                                 "env": {**env, "MYSTICAL_COMPUTER_SESSION": computer}}} if computer else {}),
            }}, f)
    except BaseException:
        shutil.rmtree(d, ignore_errors=True)   # half-written can already hold a token
        raise
    return path


# The flag each browser MCP takes for the three AI BROWSER settings (hidden,
# binary, profile folder) and for where its unnamed files go, keyed by the
# package in its args rather than by its `claude mcp list` name, so a server
# someone renamed is still caught.
_BROWSER_MCP_FLAGS = {
    "@playwright/mcp": ("--headless", "--executable-path", "--user-data-dir", "--output-dir"),
    "chrome-devtools-mcp": ("--headless", "--executablePath", "--userDataDir", None),
}


def _with_browser(defn: dict, cwd: "str | None" = None) -> dict:
    """A server definition with the AI BROWSER settings appended as flags, when it
    is one of the two browser MCPs; anything else unchanged. A flag the user's own
    definition already carries is left to them — yargs would turn a repeated
    --userDataDir into a list.

    Playwright writes its unnamed files (a screenshot without a file name, page
    snapshots, console logs) to <cwd>/.playwright-mcp, loose in the repo; they
    go to the day's folder under .mystical/screenshots instead, as _MYSTICAL_NOTE
    asks of named ones. chrome-devtools keeps those in the reply or the temp dir."""
    args = list(defn.get("args") or [])
    flags = next((f for pkg, f in _BROWSER_MCP_FLAGS.items() if any(pkg in a for a in args)), None)
    if not flags:
        return defn
    own = {a.split("=", 1)[0] for a in args}
    headless, binary, profile, output = flags
    extra = [headless] if config.AI_BROWSER_HEADLESS and headless not in own else []
    if config.AI_BROWSER_EXECUTABLE and binary not in own:
        extra += [binary, config.AI_BROWSER_EXECUTABLE]
    if config.AI_BROWSER_PROFILE and profile not in own:
        extra += [profile, config.AI_BROWSER_PROFILE]
    if output and cwd and output not in own:
        extra += [output, os.path.join(cwd, ".mystical", "screenshots", time.strftime("%Y-%m-%d"))]
    return {**defn, "args": args + extra} if extra else defn


def _configured_mcp_servers(cwd: "str | None") -> dict:
    """Every MCP server definition we can read back out of config, by name —
    user and local scope from ~/.claude.json, project scope from .mcp.json.

    Best-effort: a file we can't read just means fewer servers we can re-declare,
    which _external_mcp turns into leaving the ambient config alone."""
    out: dict = {}

    def merge(d) -> None:
        if isinstance(d, dict):
            out.update({k: v for k, v in d.items() if isinstance(v, dict)})

    try:
        with open(os.path.expanduser("~/.claude.json"), encoding="utf-8") as f:
            user = json.load(f)
        merge(user.get("mcpServers"))
        merge(((user.get("projects") or {}).get(cwd) or {}).get("mcpServers"))
    except (OSError, ValueError, AttributeError):
        pass
    try:
        with open(os.path.join(cwd or ".", ".mcp.json"), encoding="utf-8") as f:
            merge(json.load(f).get("mcpServers"))
    except (OSError, ValueError, AttributeError):
        pass
    return out


def _external_mcp(disabled_tools: "list[str] | None",
                  cwd: "str | None") -> "tuple[dict, bool]":
    """(external server definitions to inline, whether the ambient MCP config can
    be dropped with --strict-mcp-config).

    A session that never opened the Tools modal gets nothing external — and says
    so as strict mode rather than as one deny rule per server. That's the whole
    latency win: building the deny list meant asking `claude mcp list` what's
    configured, and that health-checks every server (measured 6-9s here) on the
    very thread that then spawns claude. Not loading them saves ~1.6s more
    (system/init 3.2s -> 1.5s, first token 5.5s -> 3.6s, measured).

    Once a session HAS configured its tools we do enumerate, so a server left on
    keeps working: it's re-declared from its own config-file definition, which
    preserves its OAuth (verified against teamwork/github/notion). A plugin-
    bundled server has no definition to copy, so one of those left on drops
    strict mode entirely — a run silently missing a tool the Tools modal shows as
    ON is the UI lying, and that costs more than the seconds do."""
    if disabled_tools is None:
        return {}, True
    from bridge import toolsets  # local: toolsets imports runner
    denied = set(disabled_tools)
    defs = _configured_mcp_servers(cwd)
    extra, strict = {}, True
    for s in toolsets.servers():
        if s["rule"] in denied:
            continue
        if s["name"] in defs:
            extra[s["name"]] = _with_browser(defs[s["name"]], cwd)
        elif s.get("dir"):
            # Local to a different project: this cwd's claude couldn't load it
            # even without strict mode, so skipping it hides nothing.
            continue
        else:
            strict = False
    return extra, strict


def _with_mode(args: list[str], mode: "str | None") -> list[str]:
    """`args` (EXTRA_CLAUDE_ARGS) with `mode` in place of the permission flags
    they carry: --permission-mode in either spelling, and the
    --dangerously-skip-permissions that is Bypass by another name. No mode:
    unchanged."""
    if not mode:
        return args
    out, skip = [], False
    for a in args:
        if skip:
            skip = False
        elif a == "--permission-mode":
            skip = True                  # and its value
        elif not (a.startswith("--permission-mode=") or a == "--dangerously-skip-permissions"):
            out.append(a)
    return out + ["--permission-mode", mode]


def _computer_session(job: "Job") -> "str | None":
    """The session a turn's computer-use server acts for, or None: off unless this
    chat switched it on (Tools modal), and Mac only (bridge/computer.py)."""
    from bridge import computer
    return job.store_session_id if computer.enabled(job.store_session_id) else None


def _base_cmd(prompt: str, chat_id: int, *, stream: bool,
              interactive: bool = False, model: str | None = None,
              effort: str | None = None, permission_mode: str | None = None,
              claude_session_id: str | None = None, cwd: str | None = None,
              skip_pack: bool = False, new_session: bool = False,
              fork: bool = False, disabled_tools: list[str] | None = None,
              autocompact: str | None = None, gateway: "dict | None" = None,
              rule_hooks: "dict | None" = None, policy_denied: "list | None" = None,
              computer: "str | None" = None, policy_on: tuple = (),
              run_mcp: "dict | None" = None, git_level: "tuple | None" = None,
              locked: bool = False, butler: bool = False) -> list[str]:
    """Build the `claude` argv.

    locked (start_streaming_job's locked) keeps the tools but drops everything a
    skip_pack run drops besides them (packs, MCP, hooks), and adds locked_settings(cwd):
    Claude Code's sandbox with no network, and no web tools.

    interactive=True (Mini App chat) drives Claude over the stream-json control
    protocol: the prompt is delivered on stdin (not as an arg), permissions are
    routed back to us via `--permission-prompt-tool stdio`, and we run in an
    asking permission mode so tool use surfaces Allow/Deny cards. A one-shot
    stays non-interactive and keeps EXTRA_CLAUDE_ARGS — with the caller's mode,
    when it brings one, in place of their permission flag (_with_mode). The bot
    chat's turns are interactive and bring EXTRA_CLAUDE_ARGS' own (bridge/tglive.py).

    model/effort (interactive only) map to `--model`/`--effort`; the server
    validates them before they reach here.

    new_session means claude_session_id is an id *we* minted for a session that
    doesn't exist yet — it goes in as --session-id (claude adopts it) rather than
    --resume (which requires an existing transcript).

    run_mcp is the servers a run API caller brought (name -> definition, names
    checked by bridge/run_api.py): declared with ours, over a same-named external
    one, and each one's tools allowed (--allowedTools mcp__<name>) because nobody
    is there to answer a card. Nothing else is allowed by it.
    """
    fmt = "stream-json" if stream else "json"
    bare = skip_pack or locked      # nothing beyond the run itself: no pack, MCP, hooks
    chrome = bool(config.CHROME_ACCESS and interactive and claude_session_id and not bare)
    cmd = [claude_bin(), "-p"]
    if not interactive:
        cmd.append(prompt)  # text input as an arg
    cmd += ["--output-format", fmt]
    if stream:
        cmd.append("--verbose")  # required with stream-json in -p mode
    if interactive:
        cmd += ["--input-format", "stream-json",
                "--permission-mode", permission_mode or config.MINIAPP_PERMISSION_MODE,
                "--permission-prompt-tool", "stdio"]
        if not locked and (os.getuid() != 0 or os.environ.get("IS_SANDBOX") == "1"):
            # Bypass on offer, not on: this flag only permits a switch to
            # bypassPermissions. The mode above is what runs until the user
            # picks another mid-turn (Job.set_run_settings), and claude
            # 2.1.280 refuses that switch on a child launched without this
            # ("not launched with --dangerously-skip-permissions"). Only the
            # bridge writes this child's stdin, so only the settings routes
            # can use it. Not as root outside a sandbox: claude exits at
            # startup there (its own process.getuid() check, IS_SANDBOX=1
            # the opt-out), so the flag would fail every turn — a root
            # install just can't switch a running turn to Bypass.
            cmd.append("--allow-dangerously-skip-permissions")
        if claude_session_id and not bare:
            # Goal + verify tools, on interactive runs only, alongside whichever
            # external servers this session left switched on — re-declared here
            # so --strict-mcp-config can drop everything else. Internal one-shots
            # below (an interactive one too: start_streaming_job's skip_pack)
            # still take MCP off entirely.
            extra, strict = _external_mcp(disabled_tools, cwd)
            extra = {**extra, **(run_mcp or {})}
            cmd += ["--mcp-config", _mcp_config(claude_session_id, extra, gateway, computer)]
            if run_mcp:
                cmd += ["--allowedTools", ",".join(f"mcp__{n}" for n in run_mcp)]
            if chrome:
                cmd.append("--chrome")
            if strict:
                cmd.append("--strict-mcp-config")
                if disabled_tools is None:
                    # Nothing external got loaded, so there's nothing left to
                    # deny — and settling it here is what keeps the fallback
                    # below (and its `claude mcp list` call) off this path.
                    disabled_tools = []
            if paths.pack_for(claude_session_id):   # the pack's gate: on, and an attended origin
                cmd += ["--plugin-dir", paths.PACK_DIR]
            if paths.design_pack_for(claude_session_id):   # DESIGN PACK's gate, beside Matt's or alone
                cmd += ["--plugin-dir", paths.DESIGN_DIR]
    if model:
        cmd += ["--model", model]
    if effort:
        cmd += ["--effort", effort]
    if autocompact and not skip_pack:
        # Window size at which claude compacts itself. Internal one-shots skip it:
        # a titler call is one turn and never near the window.
        cmd += ["--autocompact", autocompact]
    if claude_session_id:
        cmd += (["--session-id", claude_session_id] if new_session
                else ["--resume", claude_session_id])
        if fork:
            # Duplicated session: resume the source transcript but let claude
            # mint a new id, so the original is never appended to.
            cmd.append("--fork-session")
    if bare:
        graph = ""
    elif claude_session_id and claude_session_id in _session_packs:
        graph = _session_packs[claude_session_id]
    else:
        # No graph pack: every step of a turn re-read it and sessions never used
        # it (speed-and-sentry ticket 04). The nightly digest is frozen once per
        # session: something that moved between turns must not re-write the
        # appended prompt.
        graph = _dream_pack_for(chat_id, cwd)
        if claude_session_id:
            _session_packs[claude_session_id] = graph
    _ensure_mystical(cwd)
    # Only runs that get the goals server (below) can act on the note.
    rv_note = (_rivendell_note_for(chat_id, claude_session_id, cwd)
               if interactive and claude_session_id and not bare else "")
    pp = paths.pack_for(claude_session_id) if interactive and claude_session_id and not bare else ""
    cmd += ["--append-system-prompt", _compose_system_prompt(graph, rv_note, pp, chrome, butler=butler)]
    hooks = {}
    if interactive and not bare:
        # bridge/askhook.py: options offered in prose go back once to be asked
        # as a card. Only where AskUserQuestion can be answered: the bot's
        # plain-text path has no permission host, and internal one-shots ask nobody.
        ask = " ".join(shlex.quote(a) for a in (
            sys.executable, "-I", os.path.join(_REPO_ROOT, "bridge", "askhook.py")))
        hooks["Stop"] = [{"hooks": [{"type": "command", "command": ask}]}]
    if rv_note:
        hooks.update(_push_gate(cwd or state.project_dir(chat_id)) or {})
    if git_level and interactive and not bare:
        # bridge/gitlevel.py layer 1: (store session id, project), read live on every Bash call.
        hooks["PreToolUse"] = hooks.get("PreToolUse", []) + [_git_level_hook(*git_level)]
    for event, rows in (rule_hooks or {}).items():
        hooks[event] = hooks.get(event, []) + rows       # bridge/rules.py, beside ours
    if hooks:
        cmd += ["--settings", json.dumps({"hooks": hooks})]
    if locked:
        # No MCP server at all, no web tools, and the sandbox (merged with the rest by _one_settings).
        cmd += ["--strict-mcp-config", "--disallowedTools", ",".join(_LOCKED_DENIED_TOOLS),
                "--settings", json.dumps(locked_settings(cwd))]
    if skip_pack and not (permission_mode and not interactive):
        # Internal one-shots (titler/commit-msg) are pure text transforms
        # whose prompts embed untrusted conversation text. No tools and no
        # EXTRA_CLAUDE_ARGS (acceptEdits!) — an agentic run here is an injection
        # vector: a first message like "scan the project" gets executed, not named.
        # --strict-mcp-config with no --mcp-config means no MCP servers at all:
        # free, since --tools "" already denies their tools, and it takes ~0.9s
        # off each one-shot (5.33s -> 4.45s, mean of 3). Several run per turn.
        cmd += ["--tools", "", "--strict-mcp-config"]
    elif not interactive and permission_mode and skip_pack:
        # An internal one-shot that must *read* the repo (the next-up scout).
        # Its own permission mode instead of EXTRA_CLAUDE_ARGS: 'plan' leaves the
        # read tools available and takes editing and shell off the table. Still an
        # internal one-shot, so it skips MCP for the same second it saves above.
        cmd += ["--permission-mode", permission_mode, "--strict-mcp-config"]
    elif not interactive:
        # A one-shot with tools: EXTRA_CLAUDE_ARGS, with the caller's mode, when
        # it brings one, in place of the permission flag those carry; the rest
        # (--add-dir, --allowedTools...) is still the user's.
        cmd += _with_mode(shlex.split(config.EXTRA_CLAUDE_ARGS), permission_mode)
    if disabled_tools is None and "--strict-mcp-config" not in cmd:
        # No per-session choice on this run (a Telegram one-shot, a sessionless
        # job): same answer a never-configured session gets above — no external
        # MCP servers, said as strict mode rather than as a deny list, so this
        # path never pays for `claude mcp list` either. Only when it's None: an
        # explicit [] is the user switching everything on from the Tools modal,
        # and that has to win — a run that silently re-denies what the UI shows
        # as ON is the UI lying.
        cmd.append("--strict-mcp-config")
        disabled_tools = []
    if interactive and claude_session_id and not skip_pack:
        # A session never runs a workflow or reports review findings; their
        # descriptions were fixed context every step re-read. One Agent Tools
        # switched on (policy_on) still wins, as any ON there does.
        disabled_tools = [*(disabled_tools or []), *[t for t in _SESSION_DENIED
                                                     if t not in (disabled_tools or []) and t not in policy_on]]
    if policy_denied:
        disabled_tools = [*(disabled_tools or []), *[r for r in policy_denied if r not in (disabled_tools or [])]]
    if disabled_tools:
        # Bare tool/server names, so a switched-off tool leaves the model's
        # context entirely rather than being offered and then refused.
        cmd += ["--disallowedTools", ",".join(disabled_tools)]
    return cmd


# ---------------------------------------------------------------------------
# Blocking run (internal one-shots)
# ---------------------------------------------------------------------------

def _claim_session_id(store_session_id: str,
                      existing: "str | None") -> "tuple[str, bool, bool]":
    """(claude session id, is_new, fork). A session with no claude id yet gets one
    minted and persisted BEFORE the child spawns, so it goes in as --session-id and
    the store row is linked from the first moment — see _handle_event.

    A duplicated session has no id of its own but carries its source's in
    fork_from: it resumes that transcript with --fork-session, claude mints the new
    id, and _handle_event stores it (clearing fork_from). Nothing is written to the
    original."""
    if existing:
        return existing, False, False
    row = store.get_session(store_session_id) or {}
    if row.get("fork_from"):
        return row["fork_from"], False, True
    sid = str(uuid.uuid4())
    store.set_claude_session_id(store_session_id, sid)
    return sid, True, False


def _cancellable_call(cmd, cwd, env, timeout, cancel):
    """One-shot with Stop. communicate drains both pipes even for a long JSON answer."""
    with subprocess.Popen(cmd, cwd=cwd, env=env, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, text=True) as proc:
        end = time.monotonic() + timeout
        try:
            while not cancel.is_set():
                remaining = end - time.monotonic()
                if remaining <= 0:
                    raise subprocess.TimeoutExpired(cmd, timeout)
                try:
                    out, err = proc.communicate(timeout=min(remaining, 0.25))
                    return subprocess.CompletedProcess(cmd, proc.returncode, out, err)
                except subprocess.TimeoutExpired:
                    continue
            return subprocess.CompletedProcess(cmd, -1, "", "Stopped")
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.communicate()


def _died(rc: "int | None", err: str) -> str:
    """What a claude that ended without a result says of itself: its exit code, then the end of its
    stderr. The start can be warnings it has at every start, which hid both (MYSTICAL-2N). 900,
    since a crash report keeps 1,000 characters (reports._CAP), and whole lines, or the whole words
    a longer last one starts with: half a token has no shape left that the report's scrubber knows."""
    err = err.strip()
    if len(err) > 900:
        err = err[-900:].partition("\n")[2] or err.rpartition("\n")[2][:900].rpartition(" ")[0]
    return f"claude exited {rc}\n{err}".strip()


def run_blocking(chat_id: int, prompt: str, resume_id: str | None = None,
                 cwd: str | None = None, timeout: int | None = None, *,
                 model: str | None = None, skip_pack: bool = False,
                 permission_mode: str | None = None,
                 ponytail: str | None = None, new_session: bool = False,
                 fork: bool = False, account_slot: "int | None" = None,
                 cancel: "threading.Event | None" = None):
    cmd = _base_cmd(prompt, chat_id, stream=False, claude_session_id=resume_id,
                    cwd=cwd, model=model, skip_pack=skip_pack,
                    permission_mode=permission_mode, new_session=new_session,
                    fork=fork)
    timeout = timeout or config.RUN_TIMEOUT
    try:
        # A one-shot never reuses its prefix: the 5-minute cache (savers.ONE_SHOT_ENV).
        env = {**_run_env(ponytail, account_slot), **savers.ONE_SHOT_ENV}
        folder = cwd or state.project_dir(chat_id)
        if cancel is not None:
            proc = _cancellable_call(cmd, folder, env, timeout, cancel)
        else:
            proc = subprocess.run(cmd, cwd=folder, capture_output=True, text=True, timeout=timeout, env=env)
    except subprocess.TimeoutExpired:
        return (f"⏱️ Timed out after {timeout // 60} min.", None, None, True)
    except FileNotFoundError:
        return ("❌ `claude` not found on PATH.", None, None, True)

    if not proc.stdout.strip():
        return (f"❌ No output.\n{_died(proc.returncode, proc.stderr)}", None, None, True)

    try:
        d = json.loads(proc.stdout)
    except json.JSONDecodeError:
        raw = (proc.stdout or proc.stderr).strip()
        return (raw[:3500], None, None, proc.returncode != 0)

    return (d.get("result", "") or d.get("error", ""),
            d.get("session_id"), d.get("total_cost_usd"), bool(d.get("is_error")))


def adopt_uploads(job_id: str, paths: list[str] | None) -> list[str]:
    """Move files that arrived before their turn existed (a file sent to the bot)
    into the turn's own upload dir: the turn id IS where store.load and both
    surfaces look for its attachments."""
    out: list[str] = []
    if not paths:
        return out
    d = os.path.join(config.UPLOAD_DIR, job_id)
    os.makedirs(d, exist_ok=True)
    for i, p in enumerate(paths):
        dest = os.path.join(d, f"{i + 1}-{os.path.basename(p)}")
        try:
            os.replace(p, dest)
            try:
                os.rmdir(os.path.dirname(p))           # its own tg-<ms> folder, now empty
            except OSError:
                pass
            out.append(dest)
        except OSError as e:
            print(f"[runner] attachment dropped: {e}", file=sys.stderr)
    return out


# ---------------------------------------------------------------------------
# Streaming jobs (Mini App)
# ---------------------------------------------------------------------------

INTERRUPT_GRACE = 5.0   # seconds to wait for a graceful interrupt before SIGTERM
INTERRUPT_KILL = 2.0    # seconds after SIGTERM before SIGKILL


def _went_elsewhere(job) -> bool:
    """A device's message, or what one set going, held to one place (bridge/run_target.py) whose chat
    points elsewhere now, or whose device lost its access."""
    target = getattr(job, "target", None)
    return target is not None and target.why() is not None


def _held_back(session: dict, chat_id, job_id: "str | None", sent_by: "str | None", kept, why: str) -> "Job":
    """A start by itself that is refused (run_target.Kept) while an answered turn's process is up for a command
    or a helper. Making it a turn would end that for nothing, so it is none: the reason goes into the turn
    that is up, on the queue's row and on the bell."""
    job = Job(job_id or uuid.uuid4().hex, chat_id, session["id"])       # never registered: it is nobody's newest
    job.target, job.sent_by, job.refusal, job.error_msg, job.status = kept, sent_by, why, why, "error"
    job.elapsed = 0
    job.placed.set()
    job.exited.set()
    if (up := stays_up(session["id"])) is not None:
        up.add({"type": "log", "src": "mystical", "label": "Mystical", "text": why, "error": True})

    def go():
        try:
            from bridge import council, goals, queue_manager   # local import: runner<->* cycle
            # On a thread of its own: the queue may be what starts this, holding its lock.
            queue_manager.notify_job_done(job.store_session_id, job.id, "error", None, None, 0, error=why, unsent=why)
            council.after_turn(job, "where this chat runs has changed")
            if g := goals.held_back(job):
                notify_goal(chat_id, job.store_session_id, g)
            elif not _plugin_session(job.store_session_id):
                _notify(chat_id, f"⚠️ {_session_label(job.store_session_id)}\n{why}",
                        _session_kb(chat_id, job.store_session_id, "🛠 Open session"),
                        kind="failed", sid=job.store_session_id, body=why)
        except Exception as e:  # noqa: BLE001
            print(f"[runner] held back: {e!r}", file=sys.stderr)
    threading.Thread(target=go, daemon=True).start()
    return job


def _continue_after_turn(job, effort=None) -> bool:
    """The end of a council fix turn starts its next review round, and nothing
    else follows it. Then the flow's recorded next step; a goal re-prompts at
    the end of that step's turn instead, so one turn end never queues two. A
    ticket's turn end is judged first; the tickets it starts run in sessions of
    their own."""
    from bridge import council, goals, tickets, worklist  # local import: runner<->* cycle
    tickets.after_turn(job)
    worklist.after_turn(job)
    from bridge import wakes
    if wakes.over(job):
        return False        # its Butler's task was cancelled: nothing of its own carries it on
    if _went_elsewhere(job):
        # Only a goal goes on: one of its own does as ever, and one this message woke says why it waits.
        council.after_turn(job, "where this chat runs has changed")
        return goals.continue_after_turn(job, effort)
    return (council.after_turn(job) or paths.continue_after_turn(job, effort)
            or goals.continue_after_turn(job, effort))


def _after_turn(job, cwd: "str | None", effort: "str | None" = None, restart_killed: bool = False) -> bool:
    """A finished turn: does anything carry its session on by itself? Nothing does in a Butler's cancelled
    task (bridge/wakes.py), also when the cancel comes while this decides."""
    from bridge import carry_on, wakes  # local import: runner<->* cycle
    gone = wakes.over(job)
    # job.model, not the one it started on: a live switch (Job.set_run_settings) moves it,
    # and the resume and a limit park must run what the turn ended on.
    resumed = not restart_killed and not gone and _maybe_auto_resume(job, cwd, job.model, effort)
    if not resumed and not restart_killed:
        # An active goal queues its own next turn. After auto-resume, so a
        # limit-parked turn is picked up by the ladder rather than raced by
        # a nudge that would run against the same exhausted account. The
        # nudge reads the session's model and mode when it starts.
        resumed = _continue_after_turn(job, effort) or resumed
    # Last, and at every turn end: a carry-on for an MCP the turn switched
    # on, unless something above already starts the next turn.
    resumed = carry_on.after_turn(job, resumed or restart_killed or gone or _went_elsewhere(job)) or resumed
    if resumed and wakes.over(job):
        wakes.clear(job.store_session_id)
        return False
    return resumed


class Job:
    def __init__(self, job_id: str, chat_id: int, store_session_id: str | None = None):
        self.id = job_id
        self.chat_id = chat_id
        self.store_session_id = store_session_id  # store session row (journaling target)
        self.resume_id: str | None = None         # claude session id for this run
        self.new_session = False                  # True -> --session-id, else --resume
        self.fork = False                # duplicated session: --resume + --fork-session
        self.events: list[dict] = []
        self.status = "running"          # running | done | error
        # Set in _run_streaming's finally once the child has exited and the
        # session's run slot is free. `status` alone cannot say that: a turn
        # that ends with a background agent pending reads "done" and goes back
        # to "running" when the agent reports (see the assistant branch).
        self.exited = threading.Event()
        # What this turn is waiting on before its first token, or None once the
        # child starts talking. Deliberately NOT an event: it is a live status,
        # and an event would persist "starting Claude" into every transcript.
        self.boot: str | None = None
        self.boot_t0: float | None = None    # monotonic, when _run_streaming took the turn
        self.result: str | None = None
        self.cost: float | None = None
        self.session_id: str | None = None
        self.started = time.time()
        self.last_at = self.started      # when the last event landed (thinking gap)
        self.elapsed: int | None = None
        self.proc = None                 # subprocess.Popen, for control responses
        self.pending: list[dict] = []    # unresolved can_use_tool requests
        self.interrupted = False         # user pressed Stop
        # A prompt sent from Telegram (bridge/tglive.py): its answer is the
        # message there, so _announce_end sends no DONE/FAILED ping for it.
        self.tg_live = False
        self.told = False         # an end notice of its own already reached the chat (_maybe_auto_resume)
        self.timed_out = False           # watchdog killed the run
        # How long this run may stay silent before the watchdog kills it as
        # hung; None means config.RUN_TIMEOUT. A Rivendell run sets its own
        # kind's timeout: a subagents batch's parent turn is silent for as
        # long as its agents work.
        self.hang_timeout: float | None = None
        self.error_msg: str | None = None  # stderr/exit error when no result event came
        self.ask_dismissed = False       # you waved off the closing question (see dismiss_ask)
        self.account_slot: int | None = None  # Claude account this ran on (None = default)
        self.refusal: str | None = None   # set before spawn: the bound profile can't run (see profiles.refusal)
        self.prefix = ""                  # leads the prompt, unseen in the transcript: a provider switch's history
        self.gateway_token: "str | None" = None   # this run's reach into bridge/gateway.py
        self.runtime: str | None = None   # 'claude:<slot>' or 'acp:<agent>'; None = the default Claude login
        self.model: str | None = None     # what the child runs on; a live switch moves it
        self.default_model: str | None = None     # with no pick: the one the CLI said it took
        # Our set_model / set_permission_mode requests the CLI hasn't answered
        # yet: request_id -> (subtype, value). See control_answered.
        self._controls: dict[str, tuple[str, str]] = {}
        self._held: dict[str, str] = {}   # a pick made before the child existed
        self.texts: list[str] = []       # assistant text this turn
        self.butler_context = False
        self.butler_briefed = False
        self.compacted = False
        self.context_shrank = False
        self.prior_context = None
        self.ctx_tokens: int | None = None  # window fill on the last request (see _ctx_of)
        # What the turn spent: the same four counters, summed instead of last-wins.
        # None until a message actually reports usage, so a stream that never did
        # leaves the columns NULL — unknown rather than free.
        self.tokens: dict | None = None
        self.msg_usage: dict = {}         # message id -> its usage, until a result covers it
        self.result_tokens: dict | None = None   # the results' exact sums so far
        self.cwd: str | None = None       # where claude was spawned (set by _run_streaming)
        # The MCP server to switch on for this turn whatever the session's toggles
        # say (a Rivendell newspaper's `rivendell`), and argv extras for the child
        # (the bot chat's EXTRA_CLAUDE_ARGS, bridge/tglive.py).
        self.mcp_on: str | None = None
        self.extra_args: list[str] = []
        # MCP servers a run API caller brought for this turn (bridge/run_api.py), name ->
        # definition: declared beside ours and their tools allowed without a card.
        self.mcp_servers: dict = {}
        # A run whose prompt carries untrusted text (start_streaming_job's skip_pack):
        # no tools, no MCP servers, and never resumed (_maybe_auto_resume).
        self.skip_pack = False
        # The session's origin (start_streaming_job): `node:…` is a turn another machine
        # sent here, whose cards that machine explains (bridge/cmdexplain.py).
        self.origin: str | None = None
        # Untrusted text with tools (start_streaming_job's locked): sandboxed, no
        # network, no MCP, a scrubbed env, and never resumed either.
        self.locked = False
        # A lit flow's Output style for this turn (start_streaming_job); None = the session's
        # own, which _run_streaming resolves as claude starts.
        self.style: str | None = None
        # A device's message held to where it was shown to run (bridge/run_target.py Bound), or what
        # follows from one (Kept). `placed`:
        # that was settled, right before the child started; `refused`: with a no.
        self.target = None
        self.placed = threading.Event()
        self.refused: "Exception | None" = None
        self.work_cwd: str | None = None  # worktree the shell moved into, if any
        self.hold: "retro_hold.Hold | None" = None   # a paired device's Retro, checked until its child starts
        # tool_use id -> (name, start time), for output/diff + duration on tool_done
        self.open_tools: dict[str, tuple[str, float]] = {}
        # The latest TodoWrite list, so a clip can be shown against the plan it
        # is evidence for. Last write wins: that is what the plan *is*.
        self.todos: list = []
        self.after_tool: list = []    # events to add once the tool call in flight has its result (chatplan)
        self.sub_cmds: list = []      # every shell command this turn, whole: the agent's and its sub-agents'.
        # The plan as the task tools keep it — what claude 2.1.280 -p offers
        # instead of TodoWrite: task id -> its latest status (TaskCreate's result
        # names the id, TaskUpdate moves it). The RIVENDELL card's todo bar.
        self.task_status: dict[str, str] = {}
        # tool_use id -> {notes, resolves} from a Record/Attach call, held until
        # its result comes back with the file.
        self.clip_meta: dict[str, dict] = {}
        # tool_use id -> the image file a Read opened, so the chat shows that
        # file and not the copy the CLI shrank for the model (_save_result_images).
        self.read_paths: dict[str, str] = {}
        # tool_use id -> (command, worktrees before it) for a Bash call, judged by
        # _note_work_cwd once its result says it ran.
        self.bash_cmds: dict[str, tuple[str, "set[str] | None"]] = {}
        # What Claude Code says about itself. cli_state is the last
        # system/session_state_changed (running | idle | requires_action), None
        # from a CLI that doesn't emit it, and then every reader falls back to
        # `status`. bg is the live set from system/background_tasks_changed,
        # replaced whole on every event (task id -> {type, desc, since}); bg_peak
        # the most that ran at once, so a fan-out reads as progress.
        self.cli_state: str | None = None
        self.bg: dict[str, dict] = {}
        self.bg_peak = 0
        # The background commands the watchdog took down with this finished turn
        # (their descriptions): carry_on tells the session at the turn's end.
        self.bg_ended: list[str] = []
        # A message went into this answered turn's live child (steer) and its
        # follow-up turn hasn't started yet: the queue sends nothing more till
        # it has answered too (answered_job). Cleared at the follow-up's init
        # and at any result.
        self.followup = False
        self.answered_at: float | None = None   # this turn's first result
        # The CLI retrying a request (system/api_retry); the next assistant event
        # means it got through. rate_limit is the last rate_limit_event's info.
        self.retry: dict | None = None
        self.rate_limit: dict | None = None
        # Boot recovery's run of a turn a restart cut (recovery.CONTINUED): no
        # prompt goes in, Claude Code carries the cut turn on by itself
        # (CLAUDE_CODE_RESUME_INTERRUPTED_TURN). resume_state is "waiting" until
        # it starts ("accepted") or goes idle without starting ("declined").
        self.native_resume = False
        self.resume_state: str | None = None
        # Background commands and monitors the CLI says are still running, by its
        # task id (_note_background). A turn that ends with one open is waiting
        # for it: _watchdog keeps the child, which wakes the model when it ends.
        # `bg` above is the same tasks as the pill shows them, agents included;
        # this is the set the turn waits on, with what each card needs.
        self.bg_tasks: dict[str, dict] = {}
        self.bg_cmds: dict[str, str] = {}      # tool_use id -> command, till its task starts
        self.bg_cap: float | None = None       # the agent's own wait limit (set_bg_cap); None = BG_WAIT_CAP
        self._interrupt_timer: threading.Timer | None = None
        self._resume_timer: threading.Timer | None = None
        self._lock = threading.Lock()
        self._stdin_lock = threading.Lock()

    def add(self, ev: dict):
        if ev.get("type") == "permission":
            ev = cmdexplain.mark(self, ev)
        with self._lock:
            self.events.append(ev)
            self.last_at = time.time()
        if self.store_session_id:
            _journal_q.put((self.store_session_id, self.id, ev))

    def add_pending(self, entry: dict):
        """A card now waits on you. Its command is explained beside it, never before it
        (bridge/cmdexplain.py): claim marks the card, start works in its own thread."""
        entry = cmdexplain.claim(self, entry)
        with self._lock:
            self.pending.append(entry)
        cmdexplain.start(self, entry)

    def talking(self):
        """The child's first line: nothing is loading any more. A start past
        its limit is a report on a team install, naming self.boot."""
        if self.boot_t0 is not None:
            reports.turn_start(self, time.monotonic() - self.boot_t0)
            self.boot_t0 = None
        self.boot = None

    def clear_pending(self):
        with self._lock:
            self.pending = []

    def _write_stdin(self, obj: dict) -> bool:
        """Write one JSON line to the live process's stdin (control channel).
        False when nothing took it: no child yet, or its stdin is gone (closed
        once the turn is over, or the child exited)."""
        proc = self.proc
        if proc is None or proc.stdin is None:
            return False
        line = json.dumps(obj) + "\n"
        with self._stdin_lock:
            try:
                proc.stdin.write(line)
                proc.stdin.flush()
            except (BrokenPipeError, ValueError, OSError):
                return False
        return True

    def close_stdin(self):
        proc = self.proc
        if proc is None or proc.stdin is None:
            return
        with self._stdin_lock:
            try:
                if not proc.stdin.closed:
                    proc.stdin.close()
            except (BrokenPipeError, ValueError, OSError):
                pass

    def interrupt(self) -> bool:
        """Stop the current turn: ask Claude to interrupt over the control
        channel, then escalate to SIGTERM/SIGKILL if it doesn't exit. The
        session is preserved, so the next message resumes. Returns False once
        the child has exited."""
        proc = self.proc
        if proc is None or proc.poll() is not None:
            return False
        self.interrupted = True
        self._write_stdin({"type": "control_request",
                           "request_id": uuid.uuid4().hex,
                           "request": {"subtype": "interrupt"}})
        self._interrupt_timer = threading.Timer(INTERRUPT_GRACE, self._escalate)
        self._interrupt_timer.daemon = True
        self._interrupt_timer.start()
        return True

    def _escalate(self):
        proc = self.proc
        if proc is None or proc.poll() is not None:
            return
        try:
            proc.terminate()
        except (OSError, ValueError):
            pass
        killer = threading.Timer(INTERRUPT_KILL, self._kill_if_alive)
        killer.daemon = True
        killer.start()

    def _kill_if_alive(self):
        proc = self.proc
        if proc is not None and proc.poll() is None:
            try:
                proc.kill()
            except (OSError, ValueError):
                pass

    # A deny's `message` reaches the model as the tool's result (respond).
    takes_notes = True

    def respond(self, request_id: str, *, behavior: str = "allow",
                message: str | None = None, answers: list | None = None,
                images: list | None = None, sent_by: str | None = None,
                expect: str | None = None) -> bool:
        """Answer a pending can_use_tool request. Returns False if unknown.

        `expect`: the exact card the answer is for (bridge/cardbind.py). Another one under
        the same request id is unknown.

        `sent_by`: who answered a question, when it wasn't you (bridge/sender.py).

        `images`: files pasted with a question's answer or a Deny's note (upload-dir
        paths), named to the model with it and kept on the answer's event.

        A background command's card answers through here too, as `bg:<task id>`
        (the route and both clients already carry a respond): deny stops the
        command, an answer headed `notify` ticks its checkbox."""
        if request_id.startswith("bg:"):
            if expect is not None:
                return False
            pick = next((a for a in answers or [] if isinstance(a, dict) and a.get("header") == "notify"), None)
            return self.background(request_id[3:], stop=behavior == "deny" and pick is None,
                                   notify=None if pick is None else "on" in (pick.get("labels") or []))
        with self._lock:
            entry = next((p for p in self.pending if p["request_id"] == request_id), None)
            if entry is None or not cardbind.fits(self, entry, expect):
                return False
            self.pending = [p for p in self.pending if p["request_id"] != request_id]

        if entry.get("gateway"):
            from bridge import gateway          # a Mystical tool's card: nothing of Claude's waits on it
            gateway.answer_card(self, entry, answers, behavior, message, images, sent_by)
            return True
        shots = {"images": list(images)} if images else {}
        if entry["kind"] == "question":
            resp = {"behavior": "deny",
                    "message": _answer_with(_format_answers(entry.get("questions", []), answers or []),
                                            images, self.cwd)}
            self.add({"type": "question_answered", "request_id": request_id,
                      "answers": answers or [], **shots, **({"sent_by": sent_by} if sent_by else {})})
            _record_task_answer(self.work_cwd or self.cwd, entry.get("questions", []), answers or [])
            _forward_to_task(self.store_session_id, answers, entry.get("questions"))
        elif behavior == "allow":
            resp = {"behavior": "allow", "updatedInput": entry.get("input", {})}
            self.add({"type": "permission_resolved", "request_id": request_id,
                      "behavior": "allow"})
        else:
            resp = {"behavior": "deny",
                    "message": _answer_with(message or "The user declined this action.", images, self.cwd)}
            self.add({"type": "permission_resolved", "request_id": request_id,
                      "behavior": "deny", **shots})

        self._write_stdin({"type": "control_response", "response": {
            "subtype": "success", "request_id": request_id, "response": resp}})
        return True

    def set_run_settings(self, model: "str | None" = None,
                         permission_mode: "str | None" = None) -> bool:
        """Switch the live child's model and/or permission mode mid-turn, over
        the stream-json control channel interrupt() uses: claude 2.1.280's
        `set_model` / `set_permission_mode` control requests (bypass needs the
        offer _base_cmd makes at spawn). Returns whether anything reached the
        child; False means the caller's saved row is all the next turn gets.

        Written is not switched. The CLI answers each request on stdout, and only
        its success (control_answered) moves Job.model or, for a switch to
        bypassPermissions, approves the permission cards already waiting —
        "stop asking" has to cover the one on screen. A refusal (a managed
        disableBypassPermissionsMode, an unknown model) becomes an error row
        (_handle_event), changes nothing live, and the saved pick still stands.
        Questions (AskUserQuestion) stay open either way: they ask for a
        decision, not a permission.

        A pick that lands while the child is still being spawned (job.proc is
        None while the MCP health check and the graph pack build its argv) is
        held, and _run_streaming writes it the moment the child exists, ahead
        of the prompt (release_held).

        ponytail: a can_use_tool the CLI emits after its success answer (a check
        that began before the switch) still shows its card; it's answerable."""
        with self._lock:
            if self.proc is None:
                if self.exited.is_set():
                    return False
                if model:
                    self._held["model"] = model
                if permission_mode:
                    self._held["permission_mode"] = permission_mode
                return bool(model or permission_mode)
        sent = False
        for subtype, key, value in (("set_model", "model", model),
                                    ("set_permission_mode", "mode", permission_mode)):
            if not value:
                continue
            rid = uuid.uuid4().hex
            with self._lock:          # before the write: the answer can beat us back
                self._controls[rid] = (subtype, value)
            if self._write_stdin({"type": "control_request", "request_id": rid,
                                  "request": {"subtype": subtype, key: value}}):
                sent = True
            else:
                with self._lock:
                    self._controls.pop(rid, None)
        return sent

    def release_held(self) -> None:
        """Write the picks set_run_settings held while the child was spawning.
        _run_streaming calls it right after job.proc is set, before the prompt;
        the lock orders it after any hold that saw no child yet."""
        with self._lock:
            held, self._held = self._held, {}
        if held:
            self.set_run_settings(**held)

    def control_answered(self, request_id: "str | None", ok: bool) -> None:
        """The CLI's answer to one of set_run_settings' requests. Its success is
        the moment the switch is real: the model moves, and a switch to
        bypassPermissions approves the permission cards already waiting —
        except what Bypass itself would still ask about (_bypass_still_asks),
        and nothing at all on a run that brought its own argv (extra_args),
        whose --settings can hold an ask rule meant to confirm every call.
        Answers to anything else (interrupt) are not ours to act on."""
        with self._lock:
            sent = self._controls.pop(request_id, None)
        if not ok or sent is None:
            return
        subtype, value = sent
        if subtype == "set_model":
            self.model = value
        elif value == "bypassPermissions" and not self.extra_args:
            with self._lock:
                waiting = [p["request_id"] for p in self.pending
                           if p.get("kind") == "permission" and not _bypass_still_asks(p)]
            for rid in waiting:
                self.respond(rid, behavior="allow")

    def snapshot(self, cursor: int) -> dict:
        with self._lock:
            out = {
                "status": self.status,
                "now": time.time(),      # this clock, for a machine that follows it (sender.here)
                "events": self.events[cursor:],
                "next_cursor": len(self.events),
                "pending": [cmdexplain.seen(self, cardbind.public(self, p)) for p in self.pending],
                "boot": self.boot,
                # Done answering, its child kept for a background command that can
                # wake it: a hub following this turn from another machine keeps
                # following (bridge/node_run.py), as the turn isn't over.
                "waiting": self.bg_waiting(),
                # Its child gone and its slot free: an answered turn whose child lives
                # on (a background agent wakes the model in the same turn) isn't over.
                "exited": self.exited.is_set(),
            }
            if self.status != "running":
                out.update(result=self.result, cost=self.cost,
                           elapsed=self.elapsed, session_id=self.session_id)
            return out

    def background(self, task_id: str, *, stop: bool = False, notify: "bool | None" = None) -> bool:
        """What the card of a background command can do. `stop` asks the CLI to
        end that one task (the stop_task control request, CLI 2.1.323): its
        task_notification then closes the card, and the model is not woken for
        it. `notify` is the card's checkbox: prompt the agent if the wait on
        this command runs out (_watchdog, BG_WAIT_CAP). False for a task that
        is not running, or a child that can no longer be told."""
        task = self.bg_tasks.get(task_id)
        if task is None or self.exited.is_set():
            return False
        if notify is not None:
            task["notify"] = bool(notify)
            self.add({"type": "background_set", "id": task_id, "notify": bool(notify)})
        if stop:
            return self._write_stdin({"type": "control_request", "request_id": uuid.uuid4().hex,
                                      "request": {"subtype": "stop_task", "task_id": task_id}})
        return True

    def set_bg_cap(self, seconds: float) -> int:
        """The agent's own limit on how long this turn waits, in silence, on its
        background commands: a minute at least, never past BG_WAIT_CAP."""
        self.bg_cap = float(max(60, min(int(seconds), int(BG_WAIT_CAP))))
        self.add({"type": "background_set", "cap": int(self.bg_cap)})
        return int(self.bg_cap)

    def bg_waiting(self) -> bool:
        """The turn said its piece and its child lives on for a background
        command or monitor: it wakes when one ends, or a new message ends the
        wait (end_bg_wait)."""
        return self.status != "running" and bool(self.bg_tasks) and not self.exited.is_set()

    def activity(self) -> dict:
        """A short 'what is it doing right now' label for the jobs monitor:
        awaiting input, the latest tool call, or thinking — plus a tool count."""
        with self._lock:
            pending = list(self.pending)
            tools = 0
            last_tool = None
            for ev in self.events:
                if ev.get("type") == "tool":
                    tools += 1
                    last_tool = ev
        if pending:
            kinds = {p.get("kind") for p in pending}
            kind = "question" if "question" in kinds else "permission"
            label = "awaiting your answer" if kind == "question" else "awaiting your approval"
            return {"state": "awaiting", "kind": kind, "label": label, "tools": tools}
        if self.bg_waiting():
            n = len(self.bg_tasks)
            return {"state": "background", "tools": tools,
                    "label": f"waiting on {n} background command{'s' if n > 1 else ''}"}
        if last_tool is not None:
            name = last_tool.get("name", "")
            summary = last_tool.get("summary", "")
            return {"state": "tool",
                    "label": (f"{name}: {summary}" if summary else name) or "working…",
                    "tools": tools}
        return {"state": "thinking", "label": "thinking…", "tools": tools}


class AcpJob(Job):
    """A turn run by a non-Claude agent over ACP (bridge/acp.py). Same events,
    cards and Stop as a Claude job; the control channel is JSON-RPC, so every
    stream-json write path is closed off: _write_stdin takes nothing, and
    job.proc stays None (acp keeps the process in job.conn), which leaves
    close_stdin, _escalate and _kill_if_alive nothing to act on. A pick is never
    held (set_run_settings goes straight to the agent), so release_held has
    nothing to send.

    Lock order inside acp.py is turn._lock, then job._lock: never call
    interrupt, respond or set_run_settings while holding job._lock."""

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.after_tool = None       # no stream of tool results to wait on here: a plan line goes in at once
        self.acp_account = ""            # the agent account id; "" = the CLI's own login
        self.agent_session_id = None     # the agent's own session id, once it's open
        self.conn = None                 # acp.Conn
        self.turn = None                 # acp.Turn
        self.needs_login = False         # ended on ACP's auth-required: parked for a sign-in

    def _write_stdin(self, obj):         # no stream-json stdin here
        return False

    def add(self, ev):
        # A restart's kill is no failure: no error row, so the turn left for
        # boot recovery reads INTERRUPTED, as a Claude one does (_stopping). No
        # grace needed: an agent runs in its own session, so only stop_children
        # reaches it, after shutting_down is up.
        if (ev.get("type") == "error" and state.shutting_down
                and not self.interrupted and not self.timed_out):
            return
        super().add(ev)

    def awaiting(self, kind):
        # acp's reader thread calls this: a Telegram send there would stall the
        # agent's stdout, and a live switch waiting on its answer behind it.
        threading.Thread(target=notify_awaiting, daemon=True,
                         args=(self.chat_id, self.store_session_id, kind)).start()

    @property
    def caps(self) -> dict:
        from bridge import providers
        rt = self.runtime or ""
        return providers.caps(rt.split(":", 1)[1] if rt.startswith("acp:") else None)

    @property
    def driver(self):
        """The module running this turn: bridge/acp or bridge/codex_app (bridge/providers.py)."""
        from bridge import providers
        return providers.driver_of(self)

    def interrupt(self):
        return self.driver.cancel(self, INTERRUPT_GRACE)

    # ACP's permission answer is allow/deny only: a deny's note can't ride it.
    takes_notes = False

    def respond(self, request_id, *, behavior="allow", message=None, answers=None, images=None, sent_by=None,
                expect=None):
        card = next((p for p in list(self.pending) if p.get("request_id") == request_id), None)
        if expect is not None and (card is None or not cardbind.fits(self, card, expect)):
            return False
        if card is not None and card.get("gateway"):
            from bridge import gateway
            # Answered before the card goes: the paused turn watches for it to go,
            # and must find the answer waiting.
            gateway.answer_card(self, card, answers, behavior, message, images, sent_by)
            with self._lock:
                self.pending = [p for p in self.pending if p.get("request_id") != request_id]
            return True
        return self.driver.answer(self, request_id, behavior == "allow",
                                  scope=_card_scope(answers), **({"card": card} if expect is not None else {}))

    def set_run_settings(self, model=None, permission_mode=None):
        return self.driver.set_options(self, model=model, mode=permission_mode)


def _card_scope(answers) -> str:
    """How far a permission card's Allow reaches ("", "turn" or "chat"): the answers'
    `scope` header, the shape every client sends (api.ts scopeAnswer)."""
    for a in answers or []:
        if isinstance(a, dict) and a.get("header") == "scope":
            return str(((a.get("labels") or [""])[0]))
    return ""


_jobs: dict[str, Job] = {}
_jobs_lock = threading.Lock()
_JOBS_MAX = 20


def get_job(job_id: str) -> Job | None:
    with _jobs_lock:
        return _jobs.get(job_id)


STOP_WAIT = 10.0   # how long stop_children gives its children, all of them together


def stop_children() -> None:
    """SIGTERM every live child, then SIGKILL whatever is still alive STOP_WAIT
    later: one deadline for all of them, so stuck children don't add up. Not
    Job.stop(): that marks the turn user-stopped, and turns a restart stops
    must stay resumable.

    An agent turn has no job.proc: its group goes through Conn.kill(), never
    through the Popen underneath (poll/wait there would reap the leader before
    the sweep). Each kill is bounded (a few seconds), so they run side by side
    inside the same deadline."""
    with _jobs_lock:
        procs = [j.proc for j in _jobs.values() if j.proc and j.proc.poll() is None]
        conns = [j.conn for j in _jobs.values() if isinstance(j, AcpJob) and j.conn]
    kills = [threading.Thread(target=c.kill, daemon=True) for c in conns]
    for t in kills:
        t.start()
    for p in procs:
        p.terminate()
    end = time.monotonic() + STOP_WAIT
    for p in procs:
        try:
            p.wait(timeout=max(0.0, end - time.monotonic()))
        except subprocess.TimeoutExpired:
            p.kill()
    for t in kills:
        t.join(max(0.0, end - time.monotonic()))


_FILES_NOTE = "The user attached file(s); open them before responding: "


def _answer_with(text: str, paths: "list | None", cwd: "str | None") -> str:
    """An answer the model reads as a tool result (a question's, a Deny's note), with
    what was pasted alongside it: the attached files, and in-the-chat images by their
    real paths. Not _with_images: a note that starts with /word is no command."""
    return chat_images.note(text, cwd) + (f"{_FILES_NOTE}{', '.join(paths)}\n\n{text}" if paths else text)


def _with_images(prompt: str, image_paths: list[str] | None) -> str:
    """Point the model at what it was sent. Attachments stay on disk (the upload
    dir) rather than going inline: a screenshot is a megabyte of base64, and the
    child can just read the file.

    "File(s)", not "screenshot(s)" — the tray takes any file, and telling the
    model a .csv is a screenshot is how it ends up trying to look at one.

    A leading /command stays first: the CLI runs a command only from the very
    start of the prompt, so the note goes after that one token, not before it."""
    if not image_paths:
        return prompt
    note = _FILES_NOTE + ", ".join(image_paths)
    if not prompt.startswith("/"):
        return note + "\n\n" + prompt
    cmd, *args = prompt.split(None, 1)
    return f"{cmd} {note}" + (f"\n\n{args[0]}" if args else "")


def steer(session_id: str, text: str, image_paths: list[str] | None = None,
          sent_by: "str | None" = None, said_at: "float | str | None" = sender.NOW, hold=None) -> bool:
    """Fold a message into a session's IN-FLIGHT turn instead of queueing a new
    one. A stream-json user message written to the live child mid-turn is picked
    up at the next tool-loop boundary (the CLI's queued_command fold-in), so the
    running prompt changes course. False if nothing took it: no live job, or its
    stdin already closed (the turn ended between the lookup and the write).

    Screenshots ride along as paths, exactly as a normal turn's do — the live
    child reads them off disk, so a mid-turn "look at this" works the same as
    one sent from a cold composer.

    Verified against claude 2.1.220: a turn with no tool call has no fold point,
    so a steer sent at the very end simply runs as a follow-up turn on the same
    process. Same job either way — nothing to clean up.

    `sent_by` (store.start_turn) goes on the steer's event, so history can tell your
    words from an automatic message (bridge/sender.py). A turn on another node (node_run's
    RemoteJob) forwards it there with the message. `said_at`: when it was taken in, for one
    that waited in the queue; None when nobody knows.

    An agent turn (AcpJob) can't take one: ACP has no mid-turn message, so the
    client queues instead. With the EXPERIMENTAL switch on it can come close
    (acp.soft_steer): the running tool finishes, the turn is cancelled, and the same
    session is prompted with this.

    `hold` (bridge/retro_hold.py): only into a turn here, in the folder it names. Raises Held.
    """
    said_at = sender.stamp(said_at)
    with _jobs_lock:
        # A turn waiting on background commands keeps its stdin open (see
        # _run_streaming): the message starts a follow-up turn in that process
        # and the commands keep running.
        job = next((j for j in _jobs.values() if j.store_session_id == session_id
                    and (j.status == "running" or j.bg_waiting() or _kept(j))), None)
    if hold is not None and not hold.takes(job):
        return False
    from bridge import node_run  # local import: node_run reaches this module
    if node_run._JOB_CLS is not None and isinstance(job, node_run._JOB_CLS):
        # A turn on a paired node: the node's job takes it.
        return job.steer(text, list(image_paths or []), sent_by=sent_by, said_at=said_at)
    named = {**({"sent_by": sent_by} if sent_by else {}), **({"said_at": said_at} if said_at else {})}
    if isinstance(job, AcpJob) and (experimental.enabled() or job.caps.get("steer") == "native"):
        # A native steer (Codex's turn/steer) needs no switch; ACP's soft one does.
        if not job.driver.steer(job, chat_images.note(text, job.cwd) + _with_images(text, image_paths),
                                list(image_paths or [])):
            return False
        job.add({"type": "steer", "text": text, "images": list(image_paths or []), **named})
        return True
    if job is None or job.proc is None or isinstance(job, AcpJob):
        return False
    if not job._write_stdin({"type": "user", "message": {"role": "user",
                                                         "content": chat_images.note(text, job.cwd)
                                                         + _with_images(text, image_paths)}}):
        return False
    from bridge import butler, check_waits, wakes
    if not wakes.automatic(sent_by, text):
        check_waits.carried_on(session_id, job.id)      # a stopped turn somebody writes into is a later attempt
    if job.status != "running":
        job.followup = True       # an answered turn: this starts its follow-up
        butler.turn_began(session_id, text, sent_by)
    elif butler.from_user(sent_by, text):
        check_waits.drop(session_id)      # you wrote into it: whatever it says it waits for, it says again
    job.add({"type": "steer", "text": text, "images": list(image_paths or []), **named})
    return True


def _kept(j: "Job") -> bool:
    """An answered Claude turn whose child lives on for background work the
    CLI reports (commands, monitors, Helpers: job.bg) -- the read loop keeps its
    stdin open for exactly that, so a message written now runs as a follow-up
    turn in that process. bg_waiting() is the narrower set the turn WAITS on
    (commands and monitors, not Helpers); a Helper alone left steer() blind
    while the slot stayed held ("redesign android to match ios", 2026-12-18)."""
    return (j.status != "running" and getattr(j, "proc", None) is not None
            and bool(getattr(j, "bg", None) or getattr(j, "bg_tasks", None))
            and not j.exited.is_set() and not isinstance(j, AcpJob))


def answered_job(session_id: str) -> "str | None":
    """The id of the session's answered turn whose live child can take the
    next queued prompt (_kept), or None -- also while a message sent into it
    hasn't started its follow-up yet. The prompt queue's idle_job_fn: a prompt
    queued behind such a turn would otherwise wait for its Helpers to end, with
    nothing to tell it when."""
    with _jobs_lock:
        j = next((j for j in _jobs.values() if j.store_session_id == session_id
                  and _kept(j) and not j.followup), None)
    return j.id if j else None


def stays_up(session_id: str) -> "Job | None":
    """The session's answered turn whose process, here or on its machine, is still up for something in the
    background and would start a turn of its own when that ends. A cancelled task's is stopped (bridge/butler.py)."""
    with _jobs_lock:
        return next((j for j in _jobs.values() if j.store_session_id == session_id and j.status != "running"
                     and not j.exited.is_set() and (_kept(j) or j.bg_waiting() or getattr(j, "lingering", False))), None)


def _offer_queue(job: "Job") -> None:
    """The turn answered and its child stays up (_kept): let the prompt queue
    send its next prompt in. Its own thread: the queue's lock may be held by a
    caller waiting on this very read loop (end_bg_wait)."""
    sid = job.store_session_id
    if not sid:
        return

    def go():
        try:
            from bridge import queue_manager   # local import: runner<->queue cycle
            queue_manager.kick_session(sid)
        except Exception as e:  # noqa: BLE001 - never let the queue break a run
            print(f"[runner] queue offer dropped: {e}", file=sys.stderr)

    threading.Thread(target=go, daemon=True).start()


def boot_phase(session_id: str) -> "str | None":
    """What this session's live turn is waiting on before its first token, or
    None. Same lookup as steer(): a session has at most one running job."""
    with _jobs_lock:
        job = next((j for j in _jobs.values()
                    if j.store_session_id == session_id and j.status == "running"), None)
    return job.boot if job else None


def apply_run_settings(session_id: str, model: "str | None" = None,
                       permission_mode: "str | None" = None) -> bool:
    """Switch a session's in-flight turn to a pick its row already holds (the
    settings routes save first). False when nothing live took it. The newest
    job is the only one that can still be live; whether it is, is
    Job.set_run_settings' call (a closed stdin says no)."""
    job = _latest_jobs().get(session_id)
    return job.set_run_settings(model=model, permission_mode=permission_mode) if job else False


def live_job(session_id: str) -> "Job | None":
    """The session's in-flight job, or None — what the RIVENDELL tab and the
    Rivendell worker read a run's live state off. Same lookup as steer() and
    boot_phase(): a session has at most one running job."""
    with _jobs_lock:
        return next((j for j in _jobs.values()
                     if j.store_session_id == session_id and j.status == "running"), None)


def awaiting_input() -> list[dict]:
    """Store-session ids whose live job is blocked on user input, with the kind
    ('question' | 'permission') — drives the 'waiting on you' indicator in the
    session lists. A question takes precedence if both are pending."""
    out: list[dict] = []
    with _jobs_lock:
        for j in _jobs.values():
            if j.status == "running" and j.pending and j.store_session_id:
                kinds = {p.get("kind") for p in j.pending}
                out.append({"session_id": j.store_session_id,
                            "kind": "question" if "question" in kinds else "permission"})
    return out


def _latest_jobs() -> dict[str, "Job"]:
    """The newest job per store-session id — the only one whose ending still
    describes the session. Starting another turn replaces it, so nothing that
    reads this needs state to reset."""
    latest: dict[str, Job] = {}
    with _jobs_lock:
        for j in _jobs.values():
            if not j.store_session_id:
                continue
            cur = latest.get(j.store_session_id)
            if cur is None or j.started > cur.started:
                latest[j.store_session_id] = j
    return latest


# The closing sentence when a turn signed off by asking you something. Same shape
# the transcript's ASK card splits out (web/src/lib/askback.ts): the last
# sentence, ending in "?", short enough to be a question rather than a paragraph
# that happens to end in one.
_ASK_SPLIT = re.compile(r"(?:[.!?][\"'`)\]]*\s+|\n)")
_ASK_MAX = 240
_ASK_TAIL = 1200      # the question is at the end; no need to scan a 300-line report
# How long an unanswered closing question keeps a session in the WAITING lists.
# The card stays in the transcript and you can still answer it — but nobody is
# blocked on a question you walked away from hours ago, and without a cap it sits
# in the count forever.
_ASK_TTL = 2 * 3600


def _closing_question(text: str) -> str | None:
    t = (text or "").rstrip()[-_ASK_TAIL:]
    if not t.endswith("?"):
        return None
    q = _ASK_SPLIT.split(t)[-1].strip(" \t-*>")
    return q if q.endswith("?") and len(q) <= _ASK_MAX else None


def asked_sessions() -> dict[str, str]:
    """Store-session ids whose last turn *finished* by asking you something,
    mapped to the question. It's still your move, and only you can make it."""
    out: dict[str, str] = {}
    now = time.time()
    for sid, j in _latest_jobs().items():
        if j.status != "done" or j.ask_dismissed:
            continue
        if now - j.last_at > _ASK_TTL:
            continue
        if q := _closing_question(j.result or (j.texts[-1] if j.texts else "")):
            out[sid] = q
    return out


def dismiss_ask(session_id: str) -> bool:
    """You answered the closing question with "No" — the session is done, not
    waiting on you, and saying so isn't worth a whole turn. Drops the ASK state
    without running anything."""
    j = _latest_jobs().get(session_id)
    if not j or j.status == "running":
        return False
    j.ask_dismissed = True
    return True


def running_jobs(chat_id: int) -> list[dict]:
    """Rich detail for this chat's live streaming (bridge) jobs — powers the
    background-jobs monitor. External VS Code/terminal sessions come separately
    from machine.list_running()."""
    with _jobs_lock:
        jobs = [j for j in _jobs.values()
                if j.chat_id == chat_id and (j.status == "running" or j.bg_waiting())]
    out = []
    for j in jobs:
        sid = j.store_session_id
        sess = store.get_session(sid) if sid else None
        out.append({
            "session_id": sid,
            "job_id": j.id,
            "project": sess["project"] if sess else None,
            "title": (sess["title"] if sess else None),
            "started": j.started,
            "activity": j.activity(),
        })
    out.sort(key=lambda d: d["started"] or 0, reverse=True)
    return out


# A native (VS Code/terminal) session that isn't writing *right now* but whose
# transcript was touched within this window shows as LIVE — your current working
# session, briefly paused (thinking, a long tool, reading) — instead of flat IDLE.
# native_activity flags the tighter "writing now" → working state.
_LIVE_WINDOW = 90.0


def _running_agents(claude_sid: str) -> int:
    """Subagents still in flight for a native session id (0 if it spawned none).
    Cheap: no subagents dir → two stats; the transcript read behind it goes
    on from where the last one stopped (agents._follow)."""
    return agents.session_agents({"claude_session_id": claude_sid})["running"]


def _background_view(j: "Job") -> "dict | None":
    """A turn that answered and that Claude Code calls idle, with background
    tasks still running in its process: not WORKING (the answer is in), not
    DONE either (the process lives, and a prompt now would queue behind it).
    None for anything else, a CLI that never reports its state included."""
    bg = getattr(j, "bg", None)          # a Job built bare (tests) has none of it
    if getattr(j, "cli_state", None) != "idle" or not bg or j.answered_at is None:
        return None
    tasks = sorted(bg.items(), key=lambda kv: kv[1]["since"])
    n = len(tasks)
    return {"state": "background", "kind": None, "source": "bridge",
            "label": f"monitoring {n} background task{'s' if n > 1 else ''}",
            "bg": [{"id": tid, **t} for tid, t in tasks],
            "peak": max(j.bg_peak, n), "since": j.answered_at}


def _helper_waits(bridge_running: list, awaiting_map: dict) -> dict:
    """chat id -> its WAITING status, for each chat with a helper mid-turn."""
    try:
        kids = store.helper_parents(bridge_running)
    except Exception:  # noqa: BLE001 - the status map must still answer
        return {}
    by_chat: dict[str, list] = {}
    for sid in bridge_running:      # the list's order, so the label holds still between polls
        if sid in kids:
            by_chat.setdefault(kids[sid][0], []).append((sid, kids[sid][1]))
    out = {}
    for parent, rows in by_chat.items():
        needs = [name for sid, name in rows if sid in awaiting_map]
        if needs:
            label = f"{needs[0]} needs you" if len(needs) == 1 else f"{len(needs)} agents need you"
        else:
            label = f"waiting on {rows[0][1]}" if len(rows) == 1 else f"waiting on {len(rows)} agents"
        out[parent] = {"state": "waiting", "kind": None, "source": "bridge", "label": label,
                       "agents": len(rows), "needs": len(needs)}
    return out


def _build_status(bridge_running: list, awaiting: list, jobs: list,
                  external: list, native_snap: dict) -> dict:
    """Merge bridge + native liveness into one {session_id: {state, kind, source,
    label}} map — the single status contract both web surfaces render from. State
    is 'awaiting' | 'working' | 'checking' | 'parked' | 'live' | 'idle'; bridge
    sessions are awaiting/working/checking/parked, native (VS Code/terminal) working/live/
    idle. External rows are annotated in place with their `state` for the jobs
    monitor."""
    awaiting_map = {a["session_id"]: a.get("kind") for a in awaiting}
    job_label = {j["session_id"]: (j.get("activity") or {}).get("label")
                 for j in jobs if j.get("session_id")}
    latest = _latest_jobs()
    status: dict[str, dict] = {}
    for sid in bridge_running:
        j = latest.get(sid)
        if sid in awaiting_map:
            kind = awaiting_map[sid]
            label = "awaiting your answer" if kind == "question" else "awaiting your approval"
            status[sid] = {"state": "awaiting", "kind": kind,
                           "source": "bridge", "label": label}
        elif j is not None and (bg := _background_view(j)) is not None:
            status[sid] = bg
        else:
            status[sid] = {"state": "working", "kind": None, "source": "bridge",
                           "label": job_label.get(sid) or "working…"}
            if j is not None and getattr(j, "retry", None):
                status[sid]["retry"] = dict(j.retry)
            if j is not None and getattr(j, "native_resume", False):
                status[sid]["resumed"] = True    # Claude Code carrying a cut turn on
    for sid, c in limits.credits_blocked().items():
        # Stopped on credits_required: no reset brings it back, so it is yours.
        status.setdefault(sid, {"state": "credits", "kind": None, "source": "bridge",
                                "label": "needs extra-usage credits", **c})
    # A prompt being checked against its session (bridge/relevance.py) holds the
    # send for ~10s before any job exists — surface it so the session stays in the
    # active lists instead of vanishing until the prompt is approved.
    for sid in relevance.checking_ids():
        status.setdefault(sid, {"state": "checking", "kind": None,
                                "source": "bridge",
                                "label": "checking this prompt fits…"})
    # A limit- or error-parked turn (bridge/limits.py) has no process, but it is
    # coming back on its own — reported as idle it reads as finished, and every
    # surface would announce a DONE that never happened.
    # The rest is the chat's paused card: its clock, countdown and bar, the login
    # it waits on, and the logins an ASK offered.
    for sid, p in limits.parked().items():
        status.setdefault(sid, {
            "state": "parked", "kind": p["kind"], "source": "bridge",
            "label": ("no network — goes on when it's back" if p["offline"]
                      else f"usage limit — resuming ~{limits.when_str(p['at'])}" if p["kind"] == "limit"
                      else f"API error — retrying {limits.wait_str(p['at'])}"),
            "at": p["at"], "since": p["since"], "slot": p["slot"], "offer": p["offer"], "why": p["why"],
            "offline": p["offline"]})
    # A turn that signed off with a question — the ASK card in the transcript —
    # is finished, not blocked: the work landed and nothing is parked. But the
    # next move is yours, and reported as idle it looks like nobody is waiting.
    # Last, so a session already working, checking or parked stays that way.
    for sid, q in asked_sessions().items():
        status.setdefault(sid, {"state": "asking", "kind": None,
                                "source": "bridge", "label": q})
    # A turn that ended on WaitForSession (bridge/waits.py) isn't done either:
    # it wakes on its own when the session it waits on finishes.
    for sid, w in waits.active().items():
        status.setdefault(sid, {"state": "waiting", "kind": None, "source": "bridge",
                                "label": f"waiting on {w['title']}", "on": w["on"],
                                "then": w["then"], "since": w["since"]})
    # One that said only its checks are left (bridge/check_waits.py): their verdict wakes it.
    for sid, w in check_waits.active().items():
        status.setdefault(sid, {"state": "waiting", "source": "bridge", "label": check_waits.label(w), **w})
    # One that waits on a time, a PR, a CI run or a port (bridge/timed_waits.py), or for a Butler's lock.
    # Only the board knew of these: everywhere else the chat read as idle, or done (2026-12-27).
    from bridge import butler_locks, timed_waits
    for sid, w in timed_waits.active().items():
        status.setdefault(sid, {"state": "waiting", "source": "bridge", **w})
    for sid, name in butler_locks.waiting().items():
        status.setdefault(sid, {"state": "waiting", "kind": "lock", "source": "bridge",
                                "label": f"waiting for the lock {name}"})
    # A chat whose own turn ended while its helpers (bridge/channel.py) still run isn't
    # done either: their reports wake it. Idle here, it read as finished on every surface
    # while it was only waiting (2026-11-21). No `on`: that is WaitForSession's, and a
    # prompt of yours ends no wait here. A helper stopped on a card is named, since the
    # chat can't move until you answer it.
    for parent, w in _helper_waits(bridge_running, awaiting_map).items():
        status.setdefault(parent, w)
    now = time.time()
    for row in external:
        sid = row.get("session_id")
        st = native_snap.get(sid) if sid else None
        if st and st["state"] == "working":
            row["state"] = "working"
            if sid and sid not in status:
                status[sid] = {"state": "working", "kind": None, "source": "native",
                               "label": st.get("label") or "working…"}
        # A parent blocked on subagents appends nothing to its own transcript, so
        # agents in flight are the only liveness signal it has left — without this
        # a long fan-out reads LIVE, then IDLE/DONE, while it is still working.
        elif sid and (n := _running_agents(sid)):
            row["state"] = "working"
            if sid not in status:
                status[sid] = {"state": "working", "kind": None, "source": "native",
                               "label": f"{n} agent{'s' if n > 1 else ''} working"}
        elif sid and (now - (row.get("last_active") or 0)) < _LIVE_WINDOW:
            row["state"] = "live"
            if sid not in status:
                status[sid] = {"state": "live", "kind": None, "source": "native",
                               "label": "active"}
        else:
            row["state"] = "idle"
    return status


def bridge_status(chat_id: int) -> dict:
    """_build_status over this chat's bridge sessions only: no process scan."""
    return _build_status(store.running_session_ids(chat_id), awaiting_input(),
                         running_jobs(chat_id), [], {})


def running_snapshot(chat_id: int, scan: bool = True) -> dict:
    """The full /running payload: external sessions + bridge jobs + bridge-running
    ids + awaiting list + the unified status map. Both servers return this verbatim
    so the dashboard and Mini App show identical per-session status. scan=False
    leaves out VS Code and terminal sessions (no process scan): the Live board's
    view (bridge/tgboard.py)."""
    external = machine.list_running() if scan else []
    bridge_running = store.running_session_ids(chat_id)
    awaiting = awaiting_input()
    jobs = running_jobs(chat_id)
    status = _build_status(bridge_running, awaiting, jobs, external,
                           native_activity.snapshot() if scan else {})
    # Same blind spot as the native branch of _build_status, one layer over: a
    # bridge session whose turn ended while background agents keep running holds
    # no job and appends nothing to its transcript, so the agents in flight are
    # its only liveness signal. Only sessions whose process is still up can have
    # any (bridge.agents gates on that), so the live registry bounds the scan.
    for csid in machine.live_session_ids():
        sess = store.get_by_claude_session_id(csid)
        if not sess or sess["id"] in status or sess.get("chat_id") != chat_id:
            continue
        if n := _running_agents(csid):
            status[sess["id"]] = {"state": "working", "kind": None, "source": "bridge",
                                  "label": f"{n} agent{'s' if n > 1 else ''} working", "agents": n}
    return {"external": external, "bridge_running": bridge_running,
            "jobs": jobs, "awaiting": awaiting, "status": status}


def _notify(chat_id: int | None, text: str, kb: dict | None = None, *,
            kind: "str | None" = None, sid: "str | None" = None, body: str = "",
            meta: "dict | None" = None, ask=None, always: bool = False) -> None:
    """Best-effort push (never raises into the run loop). With a `kind` and a
    `sid` the event goes in the feed (bridge/notices.py) first; with a `kind`,
    Telegram gets it only when that event's route allows it. An ask's own echo
    (notices.echo) is marked quiet: the bell keeps it, nothing knocks twice.
    Only what needs you rings: the rest arrives silent. It goes in the
    session's topic when the chat has threads (bridge/tgtopics.py). `ask`, when
    given, sends instead and says whether it did (bridge/tgask.py). always=True
    is a turn the chat started (bridge/tglive.py): its ping goes whatever the
    routes say, as no other surface would show it."""
    quiet = bool(kind and sid and notices.echo(kind, sid))
    if kind and sid:
        notices.emit(kind, sid, body=body, meta={**(meta or {}), "quiet": True} if quiet else meta)
    if sid and not quiet and str((store.get_session(sid) or {}).get("origin") or "").startswith("node:"):
        # A turn another machine sent here to run (bridge/node_run.py): that machine
        # pings its owner, and this one's Telegram stays out of it. The bell keeps it.
        quiet = True
    if quiet or not chat_id or (not always and (not config.NOTIFY_ENABLE
                                                or (kind and not notices.telegram_ok(kind)))):
        return
    try:
        if ask and ask():
            return
        send(chat_id, text, kb, silent=notices.tier(kind) != "needs",
             thread=tgtopics.thread_for(chat_id, sid))
    except Exception:  # noqa: BLE001
        pass


def _session_label(session_id: str | None) -> str:
    sess = store.get_session(session_id) if session_id else None
    if not sess:
        return "your session"
    title = sess.get("title") or sess["id"][:8]
    proj = sess.get("project")
    label = f"{title}{f' · {proj}' if proj else ''}"
    if sess.get("origin") == "butler":
        # A Butler's task (bridge/butler.py): say whose, so a card's ping names both.
        from bridge import butler  # local: butler reaches runner lazily
        t = butler.task_of(session_id)
        b = store.get_session(t["butler"]) if t else None
        if t and b:
            label += f" · task #{t['seq']} of {b.get('title') or 'Butler'}"
    return label


def _session_kb(chat_id: int | None, session_id: str | None,
                label: str = "🛠 Open Panel") -> dict | None:
    """Panel button pointing at the session this message is about."""
    if not chat_id:
        return None
    sess = store.get_session(session_id) if session_id else None
    return panel_kb(chat_id, session_id, sess.get("project") if sess else None, label)


def _plugin_session(session_id: str | None) -> bool:
    """A Rivendell run's session. Its worker pings once per JOB
    (rivendell.Worker._ping_done), so the per-turn pings stay quiet for it —
    a queue-mode batch would otherwise ping once per step, and an autonomous
    run's closing question is for its requester, in Rivendell.
    ponytail: by origin, so a turn you later send by hand in such a session
    pings nothing either; tell them apart if that ever matters."""
    sess = store.get_session(session_id) if session_id else None
    return bool(sess) and integrations.is_plugin_origin(sess.get("origin"))


def notify_awaiting(chat_id: int | None, session_id: str | None, kind: str,
                    body: str = "", job_id: "str | None" = None,
                    request_id: "str | None" = None) -> None:
    """Ping when a streaming run blocks on you (a question or an approval).
    `body` is what it asks — the command, or the question — for the bell, and
    `request_id` the card it belongs to, so a button answers that card only."""
    what = "has a question" if kind == "question" else "needs your approval"
    from bridge import butler, spinoff_follow     # lazy: runner<->* cycle
    spinoff_follow.asked(session_id, body)   # a spin-off's Ask: the chat it came from hears
    butler.asked(session_id, kind, body)     # a Butler's task: its board shows the card, the Butler hears
    job = get_job(job_id) if job_id else None
    who = "Claude"
    if experimental.enabled() and session_id:
        from bridge import handoff           # lazy: it imports profiles, as this does
        who = handoff.label(profiles.effective(store.get_session(session_id))["agent"])
    _notify(chat_id, f"❓ {who} {what} — {_session_label(session_id)}",
            _session_kb(chat_id, session_id, "❓ Answer in Panel"),
            kind="question" if kind == "question" else "approve", sid=session_id,
            body=body, meta={"job_id": job_id, "request_id": request_id} if job_id else None,
            # The ask itself, answerable from the chat; the generic ping when it can't go.
            ask=lambda: tgask.ping(chat_id, session_id, job_id, request_id),
            always=bool(job and job.tg_live))


def notify_turn_done(chat_id: int | None, session_id: str | None, is_error: bool,
                     body: str = "") -> None:
    """Ping when a streaming run finishes (or errors), so you can step away. The
    feed's line is the closing sentence, or for a failure what outcomes.py
    calls it, which a red row is useless without. A ticket's or merge's reply
    that opens with a to-do box gives its to-do instead, Telegram too: nobody
    reads those sessions, so the bell is where you learn of it (2026-11-17)."""
    if _plugin_session(session_id):
        return
    try:
        turn = (store.last_turn(session_id) if session_id else None) or {}
    except Exception:  # noqa: BLE001
        turn = {}
    out = turn.get("outcome") or {}
    unread = not is_error and (store.get_session(session_id or "") or {}).get("origin") in ("ticket", "ticket-merge")
    todo = transcript_page.todo(body) if unread else ""
    line = (f"{out['label'].capitalize()}: {out.get('detail') or ''}".strip()[:200]
            if is_error and out.get("label") else (f"To do: {todo}" if todo else transcript_page.first_line(body))[:200])
    icon, verb = ("⚠️", "hit an error") if is_error else ("✅", "finished")
    why = f"\n{line}" if (is_error or todo) and line else ""
    _notify(chat_id, f"{icon} Claude {verb} — {_session_label(session_id)}{why}",
            _session_kb(chat_id, session_id, "🛠 Open session"),
            kind="failed" if is_error else "done", sid=session_id, body=line,
            meta={"elapsed": turn["elapsed"]} if turn.get("elapsed") else None)


def notify_waiting(chat_id: int | None, session_id: str | None, on_title: str) -> None:
    """A turn that ended on WaitForSession: not DONE, it wakes on its own."""
    if _plugin_session(session_id):
        return
    _notify(chat_id, f"⧖ Claude is waiting — {_session_label(session_id)}\non {on_title}",
            _session_kb(chat_id, session_id, "🛠 Open session"),
            kind="waiting", sid=session_id, body=f"waiting on {on_title}")


def notify_goal(chat_id: int | None, session_id: str | None, goal: dict) -> None:
    """The turn that met a goal, or stopped it on something only you can give:
    said once, in place of that turn's DONE (bridge/goals.py verdict)."""
    if _plugin_session(session_id):
        return
    from bridge import goals  # local import: runner<->* cycle
    met = goal.get("state") == goals.COMPLETE
    note = " ".join((goal.get("note") or "").split())[:300]
    head = "◎ Goal met" if met else "◎ Goal needs you"
    _notify(chat_id, f"{head} — {_session_label(session_id)}\n{goals.title_of(goal)}"
                     + (f"\n{note}" if note else ""),
            _session_kb(chat_id, session_id, "🛠 Open session"),
            kind="goal_met" if met else "goal_blocked", sid=session_id,
            body=note or goals.title_of(goal))


def notify_woken(chat_id: int | None, session_id: str | None, body: str) -> None:
    """A waiting session was queued its wake-up (bridge/waits.py)."""
    if _plugin_session(session_id):
        return
    _notify(chat_id, f"⧖ Claude is carrying on — {_session_label(session_id)}\n{body}",
            _session_kb(chat_id, session_id, "🛠 Open session"),
            kind="resumed", sid=session_id, body=body)


def _announce_end(job) -> None:
    """A turn that ended by itself: WAITING when it ended on WaitForSession (it
    wakes on its own), else DONE or FAILED; then wake whoever waited on it."""
    chat = None if job.tg_live else job.chat_id     # None: the bell only (_notify)
    from bridge import butler, goals  # local import: runner<->* cycle
    if butler.quiet_end(job):
        butler.ping_late(job, chat)     # unless its Butler is too busy to tell you
        waits.target_ended(job)
        return
    from bridge import channel                      # lazy: channel reaches this module
    if channel.quiet_ping(job.store_session_id) and job.status != "error":
        waits.target_ended(job)   # a helper's turn, or a chat waiting on helpers: no ping yet
        return
    held = run_target.no_start(job)     # it says why, whatever another turn here waits for
    if g := goals.held_back(job):
        notify_goal(chat, job.store_session_id, g)
    elif not held and (w := waits.get(job.store_session_id or "")):
        notify_waiting(chat, job.store_session_id, w["title"])
    elif job.status != "error" and check_waits.pending(job.store_session_id) and not (
            butler.task_of(job.store_session_id) and butler.has_news(job)):
        # A Butler's task that only waits: its board says so. One with news pings as any end does.
        if not butler.task_of(job.store_session_id):
            notify_waiting(chat, job.store_session_id, "its checks")
    elif getattr(job, "resume_state", None) == "declined":
        # Nothing ran, so not DONE: the cut work is still waiting on you.
        notify_turn_done(chat, job.store_session_id, True,
                         body="A restart cut this turn and Claude Code didn't carry it on. "
                              "Carry it on from the turn, or leave it.")
    elif job.status != "error" and (g := goals.verdict(job)):   # an error still says so
        notify_goal(chat, job.store_session_id, g)
    else:
        notify_turn_done(chat, job.store_session_id, job.status == "error",
                         body=(job.error_msg or "") if job.status == "error" else butler.last_words(job))
    waits.target_ended(job)


# ---------------------------------------------------------------------------
# Auto-resume: only the user may stop a turn
# ---------------------------------------------------------------------------
# Five non-user ways a turn dies, five answers:
#   - The bridge is restarting (its own stop_children, or a stop signal that
#     reached the child too, takes the Claude child down): leave the turn
#     'running', with no error event, so startup recovery (bridge/recovery.py)
#     claims and resumes it on the next boot and it reads INTERRUPTED. A child
#     can die a beat before the main thread raises shutting_down; _stopping
#     waits that beat out.
#     A turn that had answered and only waited for a background command stays
#     'running' too: recovery tells its chat the command is gone (cut_wait).
#   - The account hit a usage limit: an immediate resume can only fail again, so
#     the session is parked in bridge/limits.py, which resumes it when the limit
#     resets.
#   - The API failed transiently (5xx, or a server-side 429): retry, but on
#     limits.SERVER_BACKOFF — once immediately, then 1m/5m/10m/15m/30m apart.
#     Hammering an API that's down neither helps nor keeps the transcript readable.
#   - The login behind the turn expired: no reset and no retry clears that, so
#     the turn stops and its message carries a sign-in button — and the work is
#     remembered, so signing back in resumes it (resume_after_login, below).
#   - Claude crashed while the bridge stays up (API drop, OOM, CLI failure), or
#     the RUN_TIMEOUT watchdog killed a run that went silent: resume the
#     session right here with a nudge. Consecutive failures are capped per
#     session — a completed turn resets the cap — so a session whose resume
#     itself keeps dying (or keeps timing out) can't burn tokens in a loop. That
#     cap, not the watchdog, is the runaway-cost brake.
#   - The answer is Claude Code's silent-turn reminder copied back: it reads
#     "done" (end_turn), but the model stopped mid-task on an injected line
#     nobody typed. It resumes like a crash, under the same cap.
# Only a user Stop (job.interrupted) is never auto-resumed.

RESUME_NUDGE = (
    "⏮ Your previous turn was cut off by an error — not by the user. "
    "Review your recent transcript and continue exactly where you left off; "
    "finish the task you were doing. Don't start over.")
TIMEOUT_NUDGE = (
    "⏮ Your previous turn was killed by the bridge's hang watchdog (no output "
    "for too long) — not by the user. Review your recent transcript and continue "
    "exactly where you left off; finish the task you were doing. Don't start over.")
ECHO_NUDGE = (
    "⏮ Your previous turn ended right after you repeated a system reminder "
    "(\"The user hasn't heard from you…\") as your answer — not by the user. "
    "Review your recent transcript and continue exactly where you left off; "
    "finish the task you were doing. Don't start over.")
# How every wording of that reminder starts: Claude Code's own and the server's
# (flag tengu_hushed_lark_text; CLAUDE_CODE_SILENT_TURN_REMINDER_TEXT overrides both).
SILENT_REMINDER = "The user hasn't heard from you in a while"
AUTO_RESUME_MAX = 5                 # consecutive dead turns before giving up
_resume_fails: dict[str, int] = {}  # session id -> consecutive error-ended turns


def _resumable(job: "Job", sess: "dict | None") -> bool:
    """True when a dead session can actually be --resume'd. claude_session_id is
    minted before the spawn now (see _claim_session_id), so its presence alone no
    longer proves a transcript exists: either this run reached init (job.session_id
    came back on an event), or the id predates this run (not job.new_session)."""
    if not (sess or {}).get("claude_session_id"):
        return False
    return bool(job.session_id) or not job.new_session


def _restart_killed(job: "Job") -> bool:
    """An error end while the bridge is shutting down is the restart killing the
    child, not a real failure — the turn must stay 'running' for boot recovery."""
    return (state.shutting_down and job.status == "error"
            and not job.interrupted and not job.timed_out)


# How a child dies of a stop signal: SIGTERM (systemd stopping the unit, or
# stop_children) or SIGINT (Ctrl-C, `mystical stop` signalling the process
# group) — raw as -N, or as the CLI's own 128+N exit once it handled the signal.
_STOP_EXITS = (-15, 143, -2, 130)
# How long a child that died of one waits for the bridge to say it is stopping.
STOP_GRACE = 3.0
# How long a crash waits for the rest of its stderr. Bounded: a process the CLI left behind
# can hold the pipe open long after the CLI is gone.
_LAST_WORDS_S = 2.0


def _stopping(rc: "int | None") -> bool:
    """Is the bridge going down with this child? The stop signal can reach both
    at once, and Python runs the bridge's handler on the main thread only, so a
    runner thread can see its child die before shutting_down is up. A death by a
    stop signal waits up to STOP_GRACE for the flag; any other exit doesn't."""
    # ponytail: polls a bool every 50 ms for at most STOP_GRACE. An Event would
    # wake at once; this only runs for a child that died of a stop signal.
    end = time.monotonic() + (STOP_GRACE if rc in _STOP_EXITS else 0)
    while not state.shutting_down and time.monotonic() < end:
        time.sleep(0.05)
    return state.shutting_down


def _refused_reset(job: "Job") -> "float | None":
    """When the window that refused this turn reopens (epoch s), as Claude Code
    reported it with the refusal; None without a rejected rate_limit_event."""
    rl = getattr(job, "rate_limit", None) or {}
    r = rl.get("resetsAt")
    return float(r) if rl.get("status") == "rejected" and isinstance(r, (int, float)) else None


def _maybe_auto_resume(job: "Job", cwd: str, model: str | None,
                       effort: str | None) -> bool:
    """Resume a session whose turn died without the user behind it. Returns True
    when a resume run was started (the caller then skips the error notification).
    Never an agent turn's (acp:): no parking, no resume for those (spec non-goal),
    except the one a missing login ended, which waits for its sign-in."""
    if (job.runtime or "").startswith("acp:"):
        if getattr(job, "needs_login", False) and not job.interrupted:
            _agent_auth_stop(job, cwd, model, effort)
        return False
    sid = job.store_session_id
    if not sid:
        return False
    if str((store.get_session(sid) or {}).get("origin") or "").startswith("node:"):
        # A turn a paired device sent here (bridge/node_run.py): that machine follows
        # this job and no other, so a resume here would run unseen there and hold the
        # chat's slot against its next prompt (refused as busy). It shows the error there.
        return False
    echoed = False
    if job.status == "done":
        limits.note_ok(sid)                      # a completed turn closes any limit episode
        echoed = not job.interrupted and (job.result or "").lstrip().startswith(SILENT_REMINDER)
        if not echoed:
            _resume_fails.pop(sid, None)         # healthy turn resets the cap
            return False
        # else resumed below; its text trips none of the error checks on the way
    elif job.status != "error" or job.interrupted or job.refusal:
        return False                              # a refused turn is refused again
    rl = getattr(job, "rate_limit", None) or {}
    if rl.get("errorCode") == "credits_required" or limits.is_credits_error(job.result or job.error_msg):
        # Needs purchased credits: no reset clears that, so a park would wait
        # for nothing. It is yours now; the status map lists it under NEEDS YOU.
        limits.block_credits(sid, job.account_slot, rl.get("canUserPurchaseCredits"))
        _notify(job.chat_id,
                f"⊘ {_session_label(sid)} stopped: its login needs extra-usage credits, "
                f"and waiting for the reset won't change that.",
                _session_kb(job.chat_id, sid), kind="credits", sid=sid,
                body="Its login needs extra-usage credits. Waiting for the reset won't change that.",
                always=job.tg_live)
        job.told = True
        return False
    if job.skip_pack or job.locked:
        return False                              # tools-off or locked: a resume would run with more
    if not config.AUTO_RESUME or state.shutting_down:
        return False                              # shutdown → boot recovery's job
    if limits.is_limit_error(job.result or job.error_msg):
        # Usage window exhausted: an immediate resume would just fail again.
        # Park the session; limits fires it back up when the limit resets.
        out_of = limits.limit_model(job.result or job.error_msg)
        if out_of:
            accounts.note_model_out(job.account_slot, out_of, _refused_reset(job))
        sess = store.get_session(sid)
        if not _resumable(job, sess):
            return False                          # died before init — nothing to resume
        d = limits.defer(sid, job.chat_id, cwd, model, effort,
                         slot=job.account_slot, reset_at=_refused_reset(job), out_of=out_of,
                         default_model=job.default_model, **run_target.exact(job.id))
        if d is None:
            return False                          # kept failing past resets — stay stopped
        when, first = d
        # Parked (the safety net). Now see whether the fallback ladder can do
        # better than waiting: another account. A taken rung unparks the
        # session and announces itself, so we stay quiet then. Not for a turn held to
        # its settings (bridge/only_if.py): it waits for its own login.
        if not run_target.exact(job.id) and ladder.escalate(sess, job.chat_id, dead_slot=job.account_slot, model=model, effort=effort,
                           out_of=out_of):
            return True
        if first:
            from bridge import tgboard           # lazy: tgboard imports runner
            text = (f"⏳ Claude usage limit hit — {_session_label(sid)} is paused and "
                    f"will auto-resume when the limit resets (~{limits.when_tg(when)}).")
            kb = _session_kb(job.chat_id, sid)
            _notify(job.chat_id, text, kb, kind="parked", sid=sid,
                    body=f"Hit the usage limit. It resumes on its own around {limits.when_str(when)}.",
                    always=job.tg_live,
                    ask=lambda: tgboard.limit_card(job.chat_id, sid, text, kb,
                                                   silent=notices.tier("parked") != "needs",
                                                   thread=tgtopics.thread_for(job.chat_id, sid)))
            job.told = True
        return True
    lost = limits.is_connection_error(job.result or job.error_msg)
    if lost or limits.is_server_error(job.result or job.error_msg):
        # Anthropic's side blew up, or the way there did: retry, but spaced out along the ladder.
        sess = store.get_session(sid)
        if not _resumable(job, sess):
            return False                          # died before init — nothing to resume
        if state.is_running(sid):
            return False                          # a queued prompt has the chat now: no retry would come, so it failed
        d = limits.defer_server(sid, job.chat_id, cwd, model, effort,
                                slot=job.account_slot, **run_target.exact(job.id))
        if d is None:
            return False                          # ladder exhausted — stay stopped
        when, attempt = d
        _notify(job.chat_id,
                f"⚠️ {'Lost the connection to Claude' if lost else 'Claude API error'} — retrying {_session_label(sid)} "
                f"{limits.wait_str(when)} "
                f"(attempt {attempt}/{len(limits.SERVER_BACKOFF)}).", kind="retrying", sid=sid,
                body=f"{'Connection lost' if lost else 'API error'}. Retrying {limits.wait_str(when)} "
                     f"(attempt {attempt}/{len(limits.SERVER_BACKOFF)}).", always=job.tg_live)
        job.told = True
        return True
    if limits.is_auth_error(job.result or job.error_msg):
        # The login behind this turn is dead. Resuming would re-send the same
        # prompt to the same expired token and fail identically, five times
        # over, so stop and hand back the way back in instead.
        _auth_stop(job.chat_id, sid, job.account_slot, cwd, model, effort, reply=job.tg_live, **run_target.exact(job.id))
        job.told = True
        return False
    if limits.is_outdated_error(job.result or job.error_msg):
        # The API refused this CLI for the model. A resume runs the same CLI and
        # is refused again. It can arrive as a failed compaction, so it goes
        # before the context branch, whose "/compact" would fail the same way.
        # No ping here: the turn's FAILED carries outcomes.py's "update Claude Code".
        return False
    if limits.is_context_error(job.result or job.error_msg):
        # The transcript no longer fits the window. A resume resends the same
        # too-long context, so every retry below fails identically at full turn
        # price. Stop and hand it back (its FAILED says what to do).
        return False
    fails = _resume_fails.get(sid, 0) + 1
    _resume_fails[sid] = fails
    if fails > AUTO_RESUME_MAX:
        return False                              # crash/timeout-looping — stay stopped
    sess = store.get_session(sid)
    if not sess or not sess.get("claude_session_id"):
        return False                              # died before init — nothing to resume
    slot, runtime = profiles.resume_login(sess, job.account_slot, job.runtime)
    try:
        job2 = start_streaming_job(
            job.chat_id, ECHO_NUDGE if echoed else TIMEOUT_NUDGE if job.timed_out else RESUME_NUDGE, [],
            project=cwd, session_id=sid, model=model, effort=effort, style=job.style,
            account_slot=slot, runtime=runtime, sent_by="mystical:resume",
            sent_why="the turn stopped on a repeated system reminder" if echoed
            else "the turn went silent and the watchdog restarted it" if job.timed_out
            else "an error cut the turn off", **run_target.exact(job.id))
    except Exception as e:  # noqa: BLE001
        print(f"[auto-resume] failed for {sid}: {e}", file=sys.stderr)
        return False
    if job2 is None or run_target.not_resumed(job2):
        return False                              # slot taken (e.g. the queue advanced), or refused, which its turn says
    if echoed:
        _notify(job.chat_id, f"🔄 The turn stopped on a repeated system reminder "
                             f"— resuming {_session_label(sid)}.",
                kind="resumed", sid=sid, body="It stopped on a repeated system reminder. Resuming.")
    elif job.timed_out:
        mins = (job.hang_timeout or config.RUN_TIMEOUT) // 60
        _notify(job.chat_id, f"⏱️ No output for {mins} min — "
                             f"killed as hung, resuming {_session_label(sid)}.",
                kind="resumed", sid=sid, body=f"No output for {mins} min, so it was killed as hung. Resuming.")
    else:
        _notify(job.chat_id, f"🔄 The turn was interrupted by an error "
                             f"— resuming {_session_label(sid)}.",
                kind="resumed", sid=sid, body="Interrupted by an error. Resuming.")
    return True


# ---------------------------------------------------------------------------
# Dead login: stop, and hand back the way in
# ---------------------------------------------------------------------------
# An expired OAuth session is neither a wait nor a retry — no reset clears it
# and a resume re-sends the same prompt to the same dead token — so the turn
# stops and its message carries a sign-in button. The turn is remembered per
# account slot, so accounts.submit_login_code picks the work back up the moment
# the login lands.

AUTH_NUDGE = (
    "⏮ Your previous turn was cut off because the Claude login had expired — "
    "not by the user. It is signed in again. Review your recent transcript and "
    "continue exactly where you left off; finish the task you were doing. "
    "Don't start over.")

_auth_dead: dict[int, dict] = {}      # account slot -> the turn its dead login killed


def _auth_kb(chat_id: int | None, slot: int) -> dict | None:
    """One button, the only one that helps: start the sign-in for that account.
    Private chats only — same reason panel_kb bails in a group."""
    if not chat_id or chat_id <= 0:
        return None
    return {"inline_keyboard": [[{"text": "🔐 Log in to Claude",
                                  "callback_data": f"re:{slot}"}]]}


def _auth_stop(chat_id: int | None, sid: str | None, slot: int | None,
               cwd: str | None = None, model: str | None = None,
               effort: str | None = None, reply: bool = False, cause: str | None = None) -> None:
    """Report a turn its login killed, and remember it for the sign-in to resume.

    reply=True when this message IS the answer to a prompt sent in the chat (the
    bot path): it goes out whether or not pushes are enabled, because there is
    no other surface it would show up on."""
    slot = int(slot or accounts.DEFAULT_SLOT)
    if sid and chat_id:
        _auth_dead[slot] = {"sid": sid, "chat_id": chat_id, "cwd": cwd,
                            "model": model, "effort": effort, "slot": slot, "since": time.time(),
                            **({"cause": cause} if cause else {})}
    text = (f"🔐 Claude's login has expired — {_session_label(sid)} is stopped. "
            "Sign in again and it picks up where it left off.")
    if reply and chat_id:
        notices.emit("login", sid or "", body=f"Claude's login on account {slot} expired. "
                                              "Sign in again and it picks up where it left off.",
                     meta={"slot": slot})
        send(chat_id, text, _auth_kb(chat_id, slot))
    else:
        _notify(chat_id, text, _auth_kb(chat_id, slot), kind="login", sid=sid,
                body=f"Claude's login on account {slot} expired. "
                     "Sign in again and it picks up where it left off.", meta={"slot": slot})


# The same for an agent account (Kimi, Codex, …): its CLI said the login is gone
# (ACP -32000). Keyed by (agent, account); acp_setup's LOG IN resumes it once
# the CLI's own sign-in lands and its TEST passes.
AGENT_AUTH_NUDGE = (
    "⏮ Your previous turn couldn't start because the login had expired — not "
    "by the user. It is signed in again. Review your recent transcript and "
    "continue exactly where you left off; finish the task you were doing. "
    "Don't start over.")

_agent_auth_dead: dict[tuple, dict] = {}   # (agent, account) -> the turn its login stopped


def _agent_auth_stop(job: "AcpJob", cwd, model, effort) -> None:
    agent = job.runtime.split(":", 1)[1]
    acct = job.acp_account or ""
    acp_agents.note_signed_out(agent, acct)
    p = acp_agents.preset(agent) or {"label": agent}
    if job.store_session_id and job.chat_id is not None:
        _agent_auth_dead[(agent, acct)] = {"sid": job.store_session_id, "chat_id": job.chat_id,
                                           "cwd": cwd, "model": model, "effort": effort, "since": time.time()}
    body = (f"{p['label']}'s login is gone. Sign in again (Settings ▸ AI Management ▸ "
            f"{p['label']}, LOG IN) and it picks up where it left off.")
    _notify(job.chat_id, f"🔐 {_session_label(job.store_session_id)} is stopped: {body}",
            kind="login", sid=job.store_session_id, body=body,
            meta={"agent": agent, "account": acct})
    job.told = True


def resume_after_agent_login(agent: str, acct: str) -> bool:
    """An agent account signed in (bridge/acp_setup.py): resume the turn its
    missing login stopped. Returns whether a resume actually started."""
    from bridge import wakes
    e = _agent_auth_dead.pop((agent, acct or ""), None)
    if not e or not config.AUTO_RESUME or wakes.cut_since(e["sid"], e.get("since")):
        return False
    sess = store.get_session(e["sid"])
    if not sess:
        return False
    try:
        job = start_streaming_job(e["chat_id"], AGENT_AUTH_NUDGE, [], project=e["cwd"],
                                  session_id=e["sid"], model=e["model"], effort=e["effort"],
                                  sent_by="mystical:resume", sent_why="the agent's login came back",
                                  cause=store.turn_at(e["sid"], e.get("since")) or "")
    except Exception as ex:  # noqa: BLE001
        print(f"[reauth] agent resume failed for {e['sid']}: {ex}", file=sys.stderr)
        return False
    if job is None:
        return False                              # slot taken — the user moved on
    if wakes.undo(e["sid"], e.get("since"), job=job):
        return False                              # its task was cancelled while this started it
    _notify(e["chat_id"], f"🔄 Signed in — resuming {_session_label(e['sid'])}.",
            kind="resumed", sid=e["sid"], body="Signed in again. Resuming.")
    return True


def resume_after_login(slot: "int | None") -> bool:
    """A sign-in landed (bridge/accounts.py calls this): resume the turn that
    slot's dead login killed. Returns whether a resume actually started."""
    from bridge import wakes
    e = _auth_dead.pop(int(slot or accounts.DEFAULT_SLOT), None)
    if not e or not config.AUTO_RESUME or wakes.cut_since(e["sid"], e.get("since")):
        return False
    sess = store.get_session(e["sid"])
    if not sess or not sess.get("claude_session_id"):
        return False                              # died before init — nothing to resume
    on, _ = profiles.resume_login(sess, e["slot"])
    try:
        job = start_streaming_job(e["chat_id"], AUTH_NUDGE, [], project=e["cwd"],
                                  session_id=e["sid"], model=e["model"],
                                  effort=e["effort"], account_slot=on,
                                  sent_by="mystical:resume", sent_why="you signed in again",
                                  cause=e.get("cause") or store.turn_at(e["sid"], e.get("since")) or "")
    except Exception as ex:  # noqa: BLE001
        print(f"[reauth] resume failed for {e['sid']}: {ex}", file=sys.stderr)
        return False
    if job is None or run_target.not_resumed(job):
        return False                              # slot taken — the user moved on; or refused, which its turn says
    if wakes.undo(e["sid"], e.get("since"), job=job):
        return False                              # its task was cancelled while this started it
    _notify(e["chat_id"], f"🔄 Signed in — resuming {_session_label(e['sid'])}.",
            kind="resumed", sid=e["sid"], body="Signed in again. Resuming.")
    return True


def _register(job: Job):
    with _jobs_lock:
        _jobs[job.id] = job
        if len(_jobs) > _JOBS_MAX:
            # Evict jobs whose child exited only — dropping a live one (still
            # running, or done answering while a background agent can wake it to
            # ask) would 404 its respond/interrupt and strand its card.
            done = [j for j in _jobs.values() if j.exited.is_set()]
            excess = len(_jobs) - _JOBS_MAX
            for old in sorted(done, key=lambda j: j.started)[:excess]:
                _jobs.pop(old.id, None)


# One canonical tool summarizer, defined in the dependency-free transcript module
# and reused here (and in agents.py) so a tool call renders identically whether it
# comes from the live stream or a native transcript.
_summarize_tool = transcript_jsonl._summarize_tool


def _named(q: dict) -> str:
    return q.get("header") or q.get("question") or ""


def _format_answers(questions: list, answers: list) -> str:
    """Turn the user's AskUserQuestion selections into a message Claude reads as
    the tool result (we feed it via a `deny` whose message is the answer).
    An answer may carry free-text `notes` instead of / alongside its labels —
    the escape hatch for when none of the prepared options fit."""
    # Headers can repeat (one "Task" question per repo), so each question takes
    # the next unused answer under its header; the surfaces send them in order.
    # So one without a header (ask_user may leave it out) is its place's.
    by_header: dict = {}
    for i, a in enumerate(answers):
        if isinstance(a, dict):
            place = _named(questions[i]) if len(answers) == len(questions) else None
            by_header.setdefault(a.get("header") or place, []).append(a)
    parts: list[str] = []
    for q in questions:
        header = _named(q)
        same = by_header.get(header)
        a = same.pop(0) if same else None
        if a is None and len(answers) == 1 and len(questions) == 1:
            a = answers[0] if isinstance(answers[0], dict) else None
        labels = (a or {}).get("labels") or []
        notes = ((a or {}).get("notes") or "").strip()
        if labels and notes:
            parts.append(f'For "{header}": {", ".join(labels)} — note: {notes}')
        elif labels:
            parts.append(f'For "{header}": {", ".join(labels)}')
        elif notes:
            parts.append(f'For "{header}": none of the options — {notes}')
    if not parts:
        return "The user did not select an option."
    return "The user answered. " + "; ".join(parts)


def _forward_to_task(session: "str | None", answers: "list | None", asked: "list | None" = None) -> None:
    """An answer in a Butler's chat that answers one of its tasks' open cards goes
    there too (butler.forward). Best-effort: never in the way of the answer itself."""
    try:
        from bridge import butler
        butler.forward(session, answers, asked)
    except Exception as e:  # noqa: BLE001
        print(f"[butler] passing an answer on failed: {e}", file=sys.stderr)


def _record_task_answer(cwd: "str | None", questions: list, answers: list) -> None:
    """An answered Task card (the Rivendell note's push question) goes into the
    checkout's .mystical/tasks.json, for its branch: the task tab shows it, and
    the push gate lets that branch's pushes through. Any surface's answer counts,
    because they all land here. Never raises into the answer."""
    try:
        from bridge import taskcheck
        got = taskcheck.answer_state(questions, answers)
        if got:
            top = taskcheck.toplevel(cwd)
            taskcheck.record(top, taskcheck.branch(top), got)
    except Exception as e:  # noqa: BLE001
        print(f"[runner] task answer not recorded: {e}", file=sys.stderr)


def _mcp_detail(inp) -> str:
    """An MCP call's input, readable: long strings raw (a comment body keeps
    its lines), everything else as JSON."""
    if not isinstance(inp, dict):
        return json.dumps(inp, ensure_ascii=False)[:4000]
    parts = []
    for k, v in inp.items():
        if isinstance(v, str) and ("\n" in v or len(v) > 60):
            parts.append(f"{k}:\n{v}")
        else:
            parts.append(f"{k}: {v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)}")
    return "\n".join(parts)[:4000]


# A can_use_tool request's reason fields (claude 2.1.280's schema).
_ASK_WHY = ("requires_user_interaction", "decision_reason_type", "matched_ask_rule",
            "classifier_approvable")
# Reason types claude's own bypassPermissions just runs (2.1.280's permission
# check): no reason (a plain ask), the default/plan mode asking, the auto-mode
# classifier, a path outside the working dirs, and the generic "other". Every
# other type — an ask rule, a safety check (.git/, settings files...), a sandbox
# override, a compound command hiding either, a hook that asked, and anything a
# newer CLI adds — leaves its card for you.
_BYPASS_RUNS = {None, "mode", "classifier", "workingDir", "other"}


def _bypass_still_asks(card: dict) -> bool:
    """Would claude's own bypassPermissions still ask about this permission
    card? Then a switch to Bypass leaves it for you. Read from 2.1.280's
    permission check: a tool that needs you in any mode (ExitPlanMode:
    requires_user_interaction), a matched ask rule, a safety check (its
    classifier_approvable says one is in the reason), a reason type outside
    _BYPASS_RUNS, and an MCP tool an org policy caps at "ask" (type "other").
    A plain ask and the auto-mode classifier's are what Bypass just runs —
    those it approves."""
    why = card.get("decision_reason_type")
    return bool(card.get("tool_name") == "ExitPlanMode"
                or card.get("requires_user_interaction")
                or card.get("matched_ask_rule") is not None
                or card.get("classifier_approvable") is not None
                or why not in _BYPASS_RUNS
                or (why == "other" and str(card.get("tool_name", "")).startswith("mcp__")))


def _own_memory_write(job: Job, req: dict) -> bool:
    """Is this ask Claude writing its own memory notes? Plain Claude writes them
    unasked in every mode, but every login past the first keeps projects/ as a
    symlink into ~/.claude/projects (bridge/accounts.py), and claude 2.1.329's
    safety check asks about a write that resolves through a symlink in every
    mode but Bypass (probed: Manual, Accept Edits, Auto). Only a file tool's
    safetyCheck on a path in this project's memory folder (the checkout's: a
    worktree shares it, as Claude's own folder naming does) that still lands
    inside that folder once resolved; anything else keeps its card, an ask rule
    matched beside the safety check too (2.1.329 still names the check; plain
    Claude asks). tests/test_real_cli_asks.py re-checks it on the real CLI (opt-in)."""
    slot = job.account_slot
    if (req.get("tool_name") not in ("Write", "Edit", "MultiEdit")
            or req.get("decision_reason_type") != "safetyCheck"
            or req.get("matched_ask_rule") is not None
            or not job.cwd or not slot or int(slot) == accounts.DEFAULT_SLOT):
        return False
    path = (req.get("input") or {}).get("file_path")
    if not isinstance(path, str) or not os.path.isabs(path):
        return False
    cwd = os.path.realpath(job.cwd)
    # shortcut: a root past 200 characters (Claude cuts and hashes its folder name) and a cwd
    # below its repo root aren't matched, so those notes still ask; fold them in if one shows up.
    for root in {cwd, git.main_checkout(cwd)}:
        mem = os.path.join(accounts.profile_dir(int(slot)), "projects",
                           re.sub(r"[^A-Za-z0-9]", "-", root), "memory")   # Claude's folder name for root
        if (os.path.normpath(path).startswith(mem + os.sep)
                and os.path.realpath(path).startswith(os.path.realpath(mem) + os.sep)):
            return True
    return False


def _handle_control_request(job: Job, obj: dict):
    """A `can_use_tool` request: queue it as pending and surface a transcript
    event (a permission card, or a question card for AskUserQuestion), or allow
    it at once when it is Claude writing its own memory notes (_own_memory_write)."""
    req = obj.get("request", {})
    if req.get("subtype") != "can_use_tool":
        return  # other control subtypes need no response from us
    rid = obj.get("request_id")
    tool = req.get("tool_name", "tool")
    if _own_memory_write(job, req):
        job._write_stdin({"type": "control_response", "response": {
            "subtype": "success", "request_id": rid,
            "response": {"behavior": "allow", "updatedInput": req.get("input", {})}}})
        return
    if tool == "AskUserQuestion":
        questions = _adopt_preview_images(job.id, rid, qshort.lift((req.get("input") or {}).get("questions", [])))
        job.add_pending({"request_id": rid, "kind": "question",
                         "tool_name": tool, "questions": questions,
                         "at": time.time()})    # since when: the card's "ASKS · 3m ago"
        job.add({"type": "question", "request_id": rid, "questions": questions})
        from bridge import rivendell  # local import: rivendell reaches runner lazily too
        if rivendell.ping_question(job, rid, questions):
            return    # a Rivendell run's own ping carries the options as buttons
    else:
        summary = _summarize_tool(tool, req.get("input", {}))
        # A command is allowed on all of it: the tail past the summary's 120 chars is
        # often the `&& git push` the card exists for.
        command = askcmd.of_claude(tool, req)
        # Why the CLI asked, in its own fields: a switch to Bypass approves
        # only what Bypass itself wouldn't ask about (_bypass_still_asks).
        job.add_pending({"request_id": rid, "kind": "permission", "tool_name": tool,
                         "summary": summary, "input": req.get("input", {}), **command,
                         **{k: req.get(k) for k in _ASK_WHY}})
        ev = {"type": "permission", "request_id": rid, "tool_name": tool, "summary": summary}
        inp = req.get("input") or {}
        if tool.startswith("mcp__"):
            # The whole call, not 120 chars of it: an MCP write (a tracker
            # comment, a status change) is judged on its full text.
            ev["detail"] = _mcp_detail(inp)
        elif tool == "ExitPlanMode" and inp.get("plan"):
            # The plan is what's being approved; the card renders it as markdown.
            ev["detail"] = str(inp["plan"])[:8000]
        elif command:
            ev.update(command)
        elif (full := transcript_jsonl.tool_detail(tool, inp)):
            ev["detail"] = full
        job.add(ev)
    ask = ((questions or [{}])[0].get("question") or ""
           if tool == "AskUserQuestion" else f"{tool}: {summary}")
    notify_awaiting(job.chat_id, job.store_session_id,
                    "question" if tool == "AskUserQuestion" else "permission",
                    body=ask, job_id=job.id, request_id=rid)


def _ctx_of(usage: dict) -> "int | None":
    """How full the context window was for the request that produced this message:
    fresh input + what was read from cache + what was just written to it.

    The *last* assistant message's figure is the window fill. Summing this across
    a turn's messages (as transcript_jsonl does, deliberately) measures spend
    instead, and reads an order of magnitude high as a meter."""
    if not isinstance(usage, dict):
        return None
    n = ((usage.get("input_tokens") or 0)
         + (usage.get("cache_read_input_tokens") or 0)
         + (usage.get("cache_creation_input_tokens") or 0))
    return n or None


_USAGE_KEYS = (("in", "input_tokens"), ("out", "output_tokens"),
               ("cache_w", "cache_creation_input_tokens"),
               ("cache_r", "cache_read_input_tokens"))


def _add_usage(job: "Job", usage: dict, msg_id: "str | None" = None) -> None:
    """Add one message's usage to the turn's running total. Summed, not
    last-wins: the last message's figure is how full the window was, the sum is
    what the turn spent. Both are wanted, for different readouts.

    Counted once per message id: the CLI emits one `assistant` event per content
    block, each repeating its message's usage, so summing events multiplied the
    cache reads by the block count. That usage is also the message's as it
    started, so output reads near zero here; each `result` brings the exact
    figures for the requests it covers (_add_result_usage)."""
    if not isinstance(usage, dict) or not any(usage.get(k) for _, k in _USAGE_KEYS):
        return
    job.msg_usage[msg_id or f"#{len(job.msg_usage)}"] = usage
    _sum_usage(job)


def _add_result_usage(job: "Job", usage) -> None:
    """A `result`'s usage: exact, and per query (a woken turn's second result
    covers only its own requests, checked against the CLI 2026-11-08), so it adds
    to the turn and replaces the estimate of the messages it covers. Main thread
    only: helpers' spend is in their own transcripts (bridge/meter.py)."""
    if not isinstance(usage, dict) or not any(usage.get(k) for _, k in _USAGE_KEYS):
        return
    base = job.result_tokens or {key: 0 for key, _ in _USAGE_KEYS}
    job.result_tokens = {key: base[key] + (usage.get(src) or 0) for key, src in _USAGE_KEYS}
    job.msg_usage.clear()
    _sum_usage(job)


def _sum_usage(job: "Job") -> None:
    acc = dict(job.result_tokens or {key: 0 for key, _ in _USAGE_KEYS})
    for u in job.msg_usage.values():
        for key, src in _USAGE_KEYS:
            acc[key] += u.get(src) or 0
    job.tokens = acc
    # Flushed per message, not only in the turn's finally: SPEND polls while the
    # turn runs, and a turn accounted only once it's over reads as "unknown" for
    # exactly as long as anyone would be watching it.
    if job.store_session_id:
        store.set_turn_tokens(job.id, acc)


# Longest log line kept — a debugging window rather than an archive (see
# inspector.MAX_ENTRIES).
_LOG_MAX = 4000
# Hooks get a tighter cap than that: a SessionStart hook injects kilobytes of
# preamble, identically, on every turn — the row exists to say what fired and
# roughly what it said, and the injected text is already in the model's context.
# ponytail: one flat cap. If a blocking hook's reason ever gets cut, give the
# failures _LOG_MAX and keep this for the ones that succeeded.
_HOOK_MAX = 800
# Stderr lines journalled per turn. A child that spews would otherwise put one
# store row and one SSE frame on the wire per line; the fatal-error path still
# reads its own 50-line tail regardless.
_STDERR_LOG_MAX = 40


def _hook_log(job: Job, d: dict):
    """A hook that said something or failed. Hooks fire on nearly every tool, so
    one that ran clean and silent is noise — what's worth a row is the context it
    injected, the reason it blocked, or the way it broke. Not a SessionStart
    preamble that ran clean (store.session_start_preamble): the same text in every
    chat, it opened each one on a row per plugin that has one."""
    out = (d.get("stdout") or d.get("output") or "").strip()
    err = (d.get("stderr") or "").strip()
    code = d.get("exit_code") or 0
    bad = bool(code) or d.get("outcome") not in (None, "success")
    if not (out or err or bad):
        return
    body = "\n".join(x for x in (out, err) if x) or f"exit {code}"
    ev = {"type": "log", "src": "hook",
          "label": d.get("hook_name") or d.get("hook_event") or "hook",
          "text": body[:_HOOK_MAX], "error": bad}
    if not store.session_start_preamble(ev):
        job.add(ev)


def _trees_before(job: "Job", command: str) -> "set[str] | None":
    """The repo's worktrees from just before a Bash command that adds one, so its
    result can tell which tree it made. None for any other command, or when git
    can't say."""
    if "worktree add" not in command or not job.cwd:
        return None
    try:
        return {w["path"] for w in git.worktrees(job.cwd)} or None
    except Exception:  # noqa: BLE001 - same as _note_work_cwd: never fail a turn
        return None


def _note_work_cwd(job: "Job", command: str, before: "set[str] | None" = None) -> None:
    """Follow the session onto the worktree it works in, once a Bash command ran.

    `cd ~/projects/.worktrees/x/feat-y/web && git commit` is how an agent works a
    feature branch, and claude's own cwd never moves with it — so the session
    row keeps naming the checkout's branch while every commit lands on another
    one. Recording the tree lets the surfaces label the session with the branch
    it is actually on.

    Two things move it. A command that added a worktree of this session's repo
    (`before` holds the trees from just before it ran): a session that starts on
    main and branches off for its change is on that branch from then on, whether
    or not it ever `cd`s there. And a literal `cd` into a linked worktree, at any
    depth (git.worktree_holding); landing in the session's own tree walks it home.
    A `cd` to the main checkout never does: that is where probes, merges and
    reads of master happen mid-feature, so the label stays on the branch until
    the session enters another tree or its tree is removed (_session_brief then
    falls back to the checkout). Judged on the result, not the call: `git
    worktree add … && cd …` names a tree that only exists once the line has run.
    A `cd /tmp`, a relative `cd`, or a command that merely reads a worktree
    leaves the label alone — a wrong branch on the card is worse than a stale
    one. Best-effort; never raises into the turn."""
    if not (job.store_session_id and job.cwd):
        return
    try:
        made = [w["path"] for w in git.worktrees(job.cwd)
                if not w["is_main"] and w["path"] not in before] if before else []
        dest = git.shell_cd_target(command)
        tree = made[0] if len(made) == 1 else git.worktree_holding(job.cwd, dest) if dest else ""
        if not tree:
            return
        new = None if os.path.realpath(tree) == os.path.realpath(job.cwd) else tree   # None: home
        if new != job.work_cwd:
            job.work_cwd = new
            store.set_work_cwd(job.store_session_id, new)
    except Exception:  # noqa: BLE001 - a label is never worth failing a turn over
        pass


def _task_kind(task_type) -> str:
    """background_tasks_changed's task_type in a word the pill can print:
    local_bash is a shell, anything agent-shaped an agent."""
    t = str(task_type or "")
    return "shell" if "bash" in t or "shell" in t else "agent" if "agent" in t else "task"


def _retry_reason(d: dict) -> str:
    """api_retry's error class (rate_limit, overloaded, server_error, ...) or,
    when it names none, the HTTP status behind it; "connection" for a retry
    with no response at all."""
    err = d.get("error")
    if isinstance(err, dict):
        err = err.get("type") or err.get("error")
    if err:
        return str(err)[:40]
    status = d.get("error_status")
    return f"http_{status}" if status else "connection"


def _note_rate_limit(job: Job, info: dict) -> None:
    """A login's limits as the CLI just saw them: the composer's meter reads
    them live instead of waiting for its next poll. Best effort."""
    try:
        accounts.note_rate_limit(job.account_slot, info)
    except Exception as e:  # noqa: BLE001
        print(f"[usage] rate_limit_event not noted: {e}", file=sys.stderr)


RESUME_WAIT = 60.0   # a native resume that hasn't started by then was declined


def _resume_declined(job: "Job") -> None:
    """Claude Code went idle without carrying the cut turn on (cut too long
    ago, it hit --max-turns, an MCP result ended it), or never said anything.
    The turn says so and offers today's nudge; the process is let go."""
    if job.resume_state != "waiting":
        return
    job.resume_state = "declined"
    job.add({"type": "resume", "declined": True})
    job.close_stdin()


def _note_resume(job: "Job", d: dict) -> None:
    t = d.get("type")
    if (t == "command_lifecycle" and d.get("state") == "started") or t == "assistant" \
            or d.get("resume_reason"):
        job.resume_state = "accepted"
    elif t == "system" and d.get("subtype") == "session_state_changed" and d.get("state") == "idle":
        _resume_declined(job)


_BG_CMD_MAX = 2000


def _note_background(job: Job, d: dict) -> None:
    """Keep job.bg_tasks in step with the CLI's own task events, and put a card
    in the transcript for each background command or monitor: one event when it
    starts (what it is), one when it ends (how). Seen on CLI 2.1.323: a
    `run_in_background` Bash emits task_started (task_type local_bash) before
    its tool result, and task_notification (status completed) when it exits; a
    foreground command emits neither.

    Agents and workflows are left out: they report into their own files and
    _watchdog already waits for them through _running_agents. So is a task a
    sub-agent owns, which ends with its agent."""
    tid = str(d.get("task_id") or "")
    if not tid:
        return
    if d.get("subtype") == "task_started":
        kind = str(d.get("task_type") or "")
        if d.get("owned_by_subagent") or "agent" in kind or "workflow" in kind:
            return
        use = d.get("tool_use_id")
        cmd = job.bg_cmds.pop(use, None) or (job.bash_cmds.get(use) or ("",))[0]
        task = {"kind": "monitor" if "monitor" in kind else "command",
                "text": str(d.get("description") or "")[:300], "command": cmd[:_BG_CMD_MAX]}
        job.bg_tasks[tid] = task
        job.add({"type": "background", "id": tid, "state": "running", **task})
        return
    status = str(d.get("status") or "")
    # A monitor notifies on every event it sees; only an ending closes its card.
    if status in ("", "running", "pending") or job.bg_tasks.pop(tid, None) is None:
        return
    job.add({"type": "background_done", "id": tid, "state": status,
             "text": str(d.get("summary") or "")[:300]})


def _drop_background(job: Job, state_: str) -> list:
    """Close the cards of the background tasks a dying child takes with it.
    Returns the tasks that were open."""
    gone = []
    for tid in list(job.bg_tasks):
        gone.append(job.bg_tasks.pop(tid))
        job.add({"type": "background_done", "id": tid, "state": state_, "text": ""})
    return gone


def cut_wait(events: list) -> list:
    """The background work an answered turn was still to hear from, by its transcript: the cards open after its
    last answer, and those that ended after it with no word since (a stopped CLI ends its own on the way out).
    [] for a turn that was at work, or that waited for nothing. A wait your message or its own limit ended
    ("replaced", "expired") isn't one: that was said then."""
    # shortcut: Helpers have no card here, so an answered turn that only a Helper kept up isn't seen.
    open_, over, answered = {}, [], False
    for ev in events:
        kind = ev.get("type")
        if kind == "background":
            open_[ev.get("id")] = ev
        elif kind == "background_done":
            was = open_.pop(ev.get("id"), None)
            if was and ev.get("state") not in ("replaced", "expired"):
                over.append({**was, "state": ev.get("state")})
        elif kind == "result":
            answered, over = not ev.get("is_error"), []
        elif kind in ("text", "thinking", "tool", "steer"):
            answered = False
    return [*over, *open_.values()] if answered else []


def _bg_cap(job: Job) -> float:
    return min(job.bg_cap or BG_WAIT_CAP, BG_WAIT_CAP)


def _bg_expired_prompt(job: Job, tasks: list) -> None:
    """The wait ran out on commands whose card had "prompt the agent" ticked:
    queue the session a turn that says so, once this one has let go of its run
    slot. Without it an agent that ended its turn to wait is never told its
    command was stopped. Best-effort, on its own thread: the watchdog must
    still get to kill the child."""
    asked = [t for t in tasks if t.get("notify")]
    sid = job.store_session_id
    from bridge import wakes
    if not asked or not sid or wakes.over(job):
        return
    mins = max(1, round(_bg_cap(job) / 60))
    lines = "\n".join(f"- {t.get('text') or 'background command'}: `{(t.get('command') or '')[:400]}`"
                      for t in asked)
    text = (f"Mystical stopped what you were waiting on: nothing had finished after {mins} min "
            f"of waiting, which is this chat's limit.\n{lines}\n"
            "Read its output file for what it got to, then carry on. If it needs longer, run it "
            "again in shorter steps or raise the limit with background_wait (2 hours at most).")

    def go():
        try:
            job.exited.wait(30)
            from bridge import queue_manager   # local import: runner<->queue cycle
            sess = store.get_session(sid) or {}
            item = queue_manager.enqueue(sid, text=text, prompt=text, images=[], model=None, effort=None,
                                         permission_mode=None, width=None, sel=[], surface="background",
                                         chat_id=job.chat_id, project=sess.get("project") or "",
                                         sent_by="mystical:wait", cause=job.id,
                                         sent_why=f"its background wait ran out after {mins} min")
            if wakes.over(job):
                wakes.undo(sid, 0, item)
        except Exception as e:  # noqa: BLE001 - a wake-up is never worth a crash
            print(f"[runner] background wake-up dropped: {e}", file=sys.stderr)

    threading.Thread(target=go, daemon=True).start()


def end_bg_wait(session_id: str) -> bool:
    """End a session's wait on background commands so a new turn can start: its
    finished turn's child is still up (and holds the run slot) only to be woken
    by them. The commands die with it; the next process is told so by the CLI
    on --resume. True if a wait was ended and the slot came free.

    Waits on the slot, not job.exited: the turn's finally frees the slot and
    then calls into the prompt queue, whose lock the caller may be holding."""
    job = _latest_jobs().get(session_id)
    if job is not None and hasattr(job, "end_wait"):
        # A turn on another machine (bridge/node_run.py) waiting on its background
        # commands there: that machine ends it, and the turn here then finishes.
        return job.end_wait() if job.bg_waiting() else False
    proc = job.proc if job else None
    if job is None or proc is None or not job.bg_waiting():
        return False
    _drop_background(job, "replaced")
    try:
        proc.terminate()
    except OSError:
        pass
    deadline = time.monotonic() + INTERRUPT_KILL + 5.0
    killed = False
    while state.is_running(session_id) and time.monotonic() < deadline:
        if not killed and time.monotonic() > deadline - 5.0 and proc.poll() is None:
            killed = True
            try:
                proc.kill()
            except OSError:
                pass
        time.sleep(0.05)
    return not state.is_running(session_id)


def _handle_event(job: Job, d: dict):
    t = d.get("type")
    if job.resume_state == "waiting":
        _note_resume(job, d)
    job.talking()
    if t == "system" and d.get("subtype") == "init" and not job.model:
        job.default_model = d.get("model")
    sid = d.get("session_id")
    if sid and sid != job.session_id:
        job.session_id = sid
        # Normally a no-op: we mint the id and persist it before the spawn, so the
        # store row is already linked when the scanner first sees the JSONL. Kept
        # for the case where claude reports an id other than the one we asked for
        # (e.g. --session-id rejected on an older CLI) — the row must follow it.
        if job.store_session_id:
            store.set_claude_session_id(job.store_session_id, sid)
    if d.get("parent_tool_use_id") and t in ("assistant", "user"):
        # A sub-agent's step, not this chat's agent's. Claude Code writes it to that agent's own file,
        # which the Agents view reads (bridge/agent_team.py). Recorded here, a 100-agent turn was 7,500
        # rows of other agents' work with nothing saying whose. Its shell commands are still noted, as
        # a sub-agent running the tests is the tests having run (rules: Don't finish untested).
        if t == "assistant":
            for b in d.get("message", {}).get("content", []):
                if isinstance(b, dict) and b.get("type") == "tool_use" and b.get("name") == "Bash":
                    job.sub_cmds.append(str((b.get("input") or {}).get("command") or "")[:20000])
            del job.sub_cmds[:-400]
        return
    if t == "assistant":
        if job.status == "done":
            # ponytail: claude -p emits `result` when the model ends its turn with
            # a background task still pending, then stays alive and wakes the
            # model with the task's notification — same process, same turn. Back
            # to running, or a watchdog kill / crash from here reads as a clean
            # finish: no error row, no timeout notice, no auto-resume.
            job.status, job.elapsed = "running", None
        job.retry = None              # a reply came, so any retry got through
        usage = d.get("message", {}).get("usage") or {}
        ctx = _ctx_of(usage)
        if ctx:
            previous = job.ctx_tokens or job.prior_context
            if job.butler_context and previous and ctx < previous * 0.6:
                job.context_shrank = True
            job.ctx_tokens = ctx      # last one wins; persisted at turn end
        _add_usage(job, usage, d.get("message", {}).get("id"))   # and the running total; also at turn end
        for b in d.get("message", {}).get("content", []):
            if not isinstance(b, dict):
                continue
            if b.get("type") == "text":
                txt = (b.get("text") or "").strip()
                if txt:
                    job.texts.append(txt)
                    job.add({"type": "text", "text": txt})
            elif b.get("type") == "thinking":
                # The reasoning text rides the stream in full (and lands on disk
                # the same way) — Claude Code just never prints it. Carry it, shut
                # by default in both frontends, alongside the wall-clock gap since
                # the last thing it did. A redacted block (text stripped, only a
                # signature) still earns the bare marker it always got, provided
                # the pause was long enough to have been sat through.
                gap = int((time.time() - job.last_at) * 1000)
                txt = (b.get("thinking") or "").strip()
                if txt or gap >= transcript_jsonl.THINK_MIN_MS:
                    ev = {"type": "thinking", "ms": gap}
                    if txt:
                        ev["text"] = txt
                    job.add(ev)
            elif b.get("type") == "tool_use":
                name = b.get("name", "tool")
                inp = b.get("input", {})
                if name == "Bash":
                    cmd = inp.get("command") or ""
                    job.bash_cmds[b.get("id")] = (cmd, _trees_before(job, cmd))
                    if inp.get("run_in_background"):
                        job.bg_cmds[b.get("id")] = cmd
                    # bash_cmds forgets a command when its result arrives; the Stop rule reads this one.
                    job.sub_cmds.append(cmd[:20000])
                    del job.sub_cmds[:-400]
                elif name == "TodoWrite" and isinstance(inp.get("todos"), list):
                    job.todos = inp["todos"]
                    from bridge import chatplan   # local import: runner<->* cycle
                    chatplan.from_todos(job.store_session_id, job.todos, job)
                elif name == "TaskUpdate" and inp.get("taskId"):
                    tid = str(inp["taskId"])
                    job.task_status[tid] = str(inp.get("status")
                                               or job.task_status.get(tid, "pending"))
                elif name.endswith(("__Record", "__Attach")):
                    job.clip_meta[b.get("id")] = _clip_meta(job, inp)
                elif name == "Read" and isinstance(inp.get("file_path"), str):
                    job.read_paths[b.get("id")] = inp["file_path"]
                elif name == "Monitor":
                    job.bg_cmds[b.get("id")] = str(inp.get("command") or "")
                job.open_tools[b.get("id")] = (name, time.time())
                ev = {"type": "tool", "name": name, "id": b.get("id"),
                      "summary": _summarize_tool(name, inp)}
                if (full := transcript_jsonl.tool_detail(name, inp)):
                    ev["detail"] = full
                if (am := transcript_jsonl.agent_meta(name, inp)):
                    ev["agent"] = am
                job.add(ev)
    elif t == "user":
        for b in d.get("message", {}).get("content", []):
            if isinstance(b, dict) and b.get("type") == "tool_result":
                rid = b.get("tool_use_id")
                name, t0 = job.open_tools.pop(rid, (None, 0.0))
                if (bash := job.bash_cmds.pop(rid, None)) is not None:
                    _note_work_cwd(job, *bash)
                if name and name.startswith("mcp__mobbin__"):
                    ux_mcp.capture(name, b.get("content"), job.cwd)
                made = d.get("tool_use_result") if name == "TaskCreate" else None
                if (isinstance(made, dict) and isinstance(made.get("task"), dict)
                        and made["task"].get("id")):
                    job.task_status.setdefault(str(made["task"]["id"]), "pending")
                ms = int((time.time() - t0) * 1000) if t0 else 0
                ev = transcript_jsonl.tool_done(
                    rid, name, ms, b, d.get("tool_use_result"))
                imgs = _save_result_images(job.id, rid, b.get("content"),
                                           job.read_paths.pop(rid, None))
                if (clip := _save_result_file(job.id, rid, name, b.get("content"))):
                    imgs = imgs + [clip]
                    _telegram_shown(job, clip, name)
                    # Only on the event that actually carries a file: a panel
                    # with nothing to sit beside is not worth streaming.
                    if (meta := job.clip_meta.pop(rid, None)) is not None:
                        meta["chapters"] = _clip_chapters(b.get("content"))
                        if any(meta.values()):
                            ev["clip"] = meta
                job.clip_meta.pop(rid, None)
                if imgs:
                    ev["images"] = imgs
                job.add(ev)
                if not job.open_tools:
                    while job.after_tool:
                        job.add(job.after_tool.pop(0))
    elif t == "system" and d.get("subtype") == "init" and job.status == "done":
        # Another turn in the same process. On --resume the CLI first replays
        # the notice of a background task the last process left behind, a
        # no-op whose result ("", num_turns 0) beats our prompt (CLI 2.1.302).
        # Left done, _watchdog's shell grace killed the child mid-thinking.
        job.status, job.elapsed = "running", None
        job.followup = False
    elif t == "system" and d.get("subtype") in ("task_started", "task_notification"):
        _note_background(job, d)
    elif t == "system" and d.get("subtype") == "compact_boundary":
        job.compacted = True
    elif t == "system" and d.get("subtype") == "hook_response":
        _hook_log(job, d)
    elif t == "system" and d.get("subtype") == "session_state_changed":
        # "the session's current state rather than a transition": idle and the
        # result can come in either order, so nothing here pairs them.
        job.cli_state = d.get("state")
    elif t == "system" and d.get("subtype") == "background_tasks_changed":
        now, live = time.time(), {}
        for task in d.get("tasks") or []:
            tid = str((task or {}).get("task_id") or "")
            if tid:
                live[tid] = job.bg.get(tid) or {
                    "type": _task_kind(task.get("task_type")),
                    "desc": str(task.get("description") or "")[:2000], "since": now}
        job.bg = live
        job.bg_peak = max(job.bg_peak, len(live))
    elif t == "system" and d.get("subtype") == "api_retry":
        job.retry = {"attempt": d.get("attempt"), "max": d.get("max_retries"),
                     "delay_ms": d.get("retry_delay_ms"), "error": _retry_reason(d),
                     "at": time.time()}
        job.add({"type": "retry", **{k: job.retry[k] for k in ("attempt", "max", "delay_ms", "error")}})
    elif t == "rate_limit_event":
        info = d.get("rate_limit_info") or {}
        job.rate_limit = info
        _note_rate_limit(job, info)
        if info.get("status") == "rejected":
            # Only a refusal is worth a row: outcomes.py reads credits_required
            # off it, and a plain limit's park takes its resetsAt.
            job.add({"type": "ratelimit", "status": "rejected",
                     "error_code": info.get("errorCode"), "resets_at": info.get("resetsAt"),
                     "buy": info.get("canUserPurchaseCredits")})
    elif t == "control_response":
        # The CLI's answer to one of ours (interrupt, set_model,
        # set_permission_mode). Only a refusal earns a row: the pick it carried
        # is saved either way, and the next turn spawns with it. A success is
        # when a switch takes effect (Job.control_answered).
        r = d.get("response") or {}
        if r.get("subtype") == "error":
            job.add({"type": "log", "src": "control", "error": True,
                     "text": str(r.get("error") or "control request refused")[:_LOG_MAX]})
        job.control_answered(r.get("request_id"), r.get("subtype") == "success")
    elif t == "result":
        job.result = d.get("result", "") or d.get("error", "")
        job.cost = d.get("total_cost_usd")
        _add_result_usage(job, d.get("usage"))
        if d.get("session_id"):
            job.session_id = d["session_id"]
        # An interrupted turn may report is_error; treat it as a clean stop.
        job.status = "error" if (d.get("is_error") and not job.interrupted) else "done"
        job.followup = False
        job.answered_at = job.answered_at or time.time()
        job.elapsed = int(time.time() - job.started)
        while job.after_tool:              # a turn that ended with a tool call still open
            job.add(job.after_tool.pop(0))
        job.add({"type": "result", "result": job.result, "cost": job.cost,
                 "elapsed": job.elapsed, "is_error": job.status == "error"})


_MCP_IMG_MAX = 4                    # images kept per tool result
_MCP_IMG_BYTES = 8 * 1024 * 1024    # per image, decoded


def _save_result_images(job_id: str, rid: str, content,
                        original: "str | None" = None) -> list[str]:
    """Images a tool handed back (Playwright, chrome-devtools, Figma…), written
    next to the run's uploads so the transcript can show them instead of the word
    "image". Paths, not base64: a screenshot is a megabyte, and the event goes
    into the store and down every SSE stream. Best-effort — a tool result must
    never fail because its screenshot didn't land.

    `original` is the image file a Read opened. The CLI shrinks an image to
    2000px on its long side before the model sees it (toolUseResult.dimensions
    says so), and that shrunk copy is all the stream carries -- a 2561x6111
    design shot reached the chat at 838x2000. So a Read's image is the file
    itself, copied like an Attach, as long as it is still there."""
    if not isinstance(content, list):
        return []
    if original and (mimetypes.guess_type(original)[0] or "").startswith("image/") \
            and any(isinstance(b, dict) and b.get("type") == "image" for b in content):
        try:
            if 0 < os.path.getsize(original) <= _MCP_FILE_BYTES:
                d = os.path.join(config.UPLOAD_DIR, job_id)
                os.makedirs(d, exist_ok=True)
                fp = os.path.join(d, f"mcp-{rid or 'tool'}-0{os.path.splitext(original)[1].lower()}")
                shutil.copy2(original, fp)
                return [fp]
        except OSError as e:          # gone or unreadable: the shrunk copy still lands
            print(f"[runner] read image original dropped: {e}", file=sys.stderr)
    out: list[str] = []
    for i, b in enumerate(content):
        if len(out) >= _MCP_IMG_MAX or not isinstance(b, dict):
            continue
        if b.get("type") != "image":
            continue
        src = b.get("source") or {}
        if src.get("type") != "base64" or not isinstance(src.get("data"), str):
            continue
        ext = mimetypes.guess_extension(src.get("media_type") or "") or ".png"
        try:
            raw = base64.b64decode(src["data"], validate=True)
            if not raw or len(raw) > _MCP_IMG_BYTES:
                continue
            d = os.path.join(config.UPLOAD_DIR, job_id)
            os.makedirs(d, exist_ok=True)
            fp = os.path.join(d, f"mcp-{rid or 'tool'}-{i}{ext}")
            with open(fp, "wb") as f:
                f.write(raw)
            out.append(fp)
        except (ValueError, OSError) as e:
            print(f"[runner] tool image dropped: {e}", file=sys.stderr)
    return out


_CLIP_NOTES_CHARS = 600
_CLIP_TODOS = 12          # a plan longer than this is not a caption any more


def _clip_meta(job: "Job", inp: dict) -> dict:
    """What a Record/Attach call claims, snapshotted when the call is made.

    The plan is read here rather than at the result because a long recording can
    outlive its own todo list -- stamping the list as it was when the clip was
    asked for is what keeps `resolves` pointing at the rows it was counted
    against. Indices out of range are dropped rather than clamped: a wrong row
    lit up is worse than none."""
    notes = inp.get("notes")
    todos = [t for t in job.todos if isinstance(t, dict)][:_CLIP_TODOS]
    res = inp.get("resolves")
    res = [i for i in res if isinstance(i, int) and 0 <= i < len(todos)] if isinstance(res, list) else []
    return {
        "notes": notes.strip()[:_CLIP_NOTES_CHARS] if isinstance(notes, str) else "",
        "todos": [{"content": str(t.get("content", ""))[:200],
                   "status": str(t.get("status", ""))} for t in todos],
        "resolves": res,
    }


def _clip_chapters(content) -> list:
    """The `CHAPTERS [...]` line verify_mcp puts under the path. Anything that is
    not our own shape is no chapters at all -- this parses a tool result, so it
    stays incurious about text it did not write."""
    if not isinstance(content, list):
        return []
    for b in content:
        if not isinstance(b, dict) or b.get("type") != "text":
            continue
        lines = (b.get("text") or "").splitlines()
        if len(lines) < 2 or not lines[1].startswith("CHAPTERS "):
            continue
        try:
            got = json.loads(lines[1][len("CHAPTERS "):])
        except ValueError:
            return []
        return [{"t": float(c["t"]), "text": str(c["text"])[:200]}
                for c in got
                if isinstance(c, dict) and isinstance(c.get("t"), (int, float)) and "text" in c]
    return []


_MCP_FILE_BYTES = 64 * 1024 * 1024  # one clip or attachment, on disk


def _telegram_shown(job: "Job", path: str, name: "str | None") -> None:
    """A picture the agent showed you reaches a chat started on Telegram; one it only read
    to look at doesn't. On its own thread: an upload must not hold the stream up."""
    if not (job.tg_live and experimental.enabled() and (mimetypes.guess_type(path)[0] or "").startswith("image/")):
        return
    from bridge import telegram as tg
    threading.Thread(target=tg.send_photo, args=(job.chat_id, path), daemon=True,
                     kwargs={"thread": tgtopics.thread_for(job.chat_id, job.store_session_id)}).start()


def _save_result_file(job_id: str, rid: str, name: "str | None",
                      content) -> "str | None":
    """Record and Attach hand back a path rather than bytes -- a clip is tens of
    megabytes, and this event goes into the store and down every SSE stream, so
    base64 is out of the question. Putting the file next to the run's uploads is
    what puts it in the transcript, and makes it subject to the same pruning as
    everything else there.

    Gated on the tool name: this is our own tools' first line, not a path
    sniffed out of whatever text some other tool happened to return. Record
    writes to a temp dir nobody serves, so its clip is moved; an attachment is a
    file the human already owns somewhere, so it is copied and left where it is.
    Record stays video-only -- it cannot produce anything else, and widening it
    would let the one tool with a whole page of prose in its result publish a
    stray image path."""
    if not name or not isinstance(content, list):
        return None
    if name.endswith("__Record"):
        kinds, take = ("video/",), shutil.move
    elif name.endswith("__Attach"):
        kinds, take = ("image/", "video/"), shutil.copy2
    else:
        return None
    for b in content:
        if not isinstance(b, dict) or b.get("type") != "text":
            continue
        first = ((b.get("text") or "").splitlines() or [""])[0].strip()
        if not first or not os.path.isfile(first):
            continue
        if not (mimetypes.guess_type(first)[0] or "").startswith(kinds):
            continue
        try:
            if os.path.getsize(first) > _MCP_FILE_BYTES:
                return None
            d = os.path.join(config.UPLOAD_DIR, job_id)
            os.makedirs(d, exist_ok=True)
            # One tool call, one file: the id keeps two of them in the same turn
            # from overwriting each other, and the real name keeps the extension
            # the players key off.
            fp = os.path.join(d, f"{rid or 'tool'}-{os.path.basename(first)}")
            take(first, fp)
            return fp
        except OSError as e:
            print(f"[runner] attachment dropped: {e}", file=sys.stderr)
            return None
    return None


# A picture in an AskUserQuestion option's preview: ![alt](/absolute/path), the
# shape config.ASK_SYSTEM_PROMPT asks for.
_PREVIEW_IMG = re.compile(r"!\[([^\]\n]*)\]\(\s*<?(/[^)\s>]+)>?\s*\)")


def _adopt_preview_images(job_id: str, rid: "str | None", questions):
    """Copy the local images a question's option previews point at into the
    run's uploads, and point the previews at the copies.

    /local/attachment and the Mini App's /api/attachment serve UPLOAD_DIR and
    nothing else, on purpose, so a preview naming ~/x/.mystical/shot.png would
    draw nothing. Same contract as Attach (_save_result_file): images only, the
    same size cap, copied rather than moved because the file is whoever made
    it. Anything else in a preview (text, a path that isn't an image file)
    stays as written. Never raises: the question has to reach the human even
    when its pictures can't.

    A path two options both show is copied once and both point at that copy,
    so the card can tell the shot is the same and say so (lib/qpreview
    sharedShot) instead of looking like a mix-up (2026-11-03)."""
    if not isinstance(questions, list):
        return questions
    tag = re.sub(r"[^\w-]", "", rid or "")[:40] or "q"
    n = 0
    copied: "dict[str, str]" = {}

    def adopt(m: "re.Match") -> str:
        nonlocal n
        src = m.group(2)
        if src in copied:
            return f"![{m.group(1)}]({copied[src]})"
        try:
            if (not os.path.isfile(src)
                    or not (mimetypes.guess_type(src)[0] or "").startswith("image/")
                    or os.path.getsize(src) > _MCP_FILE_BYTES):
                return m.group(0)
            d = os.path.join(config.UPLOAD_DIR, job_id)
            os.makedirs(d, exist_ok=True)
            n += 1
            # The request id keeps two questions in one turn from overwriting
            # each other's a.png; the real name keeps the extension.
            fp = os.path.join(d, f"{tag}-{n}-{os.path.basename(src)}")
            shutil.copy2(src, fp)
            copied[src] = fp
            return f"![{m.group(1)}]({fp})"
        except OSError as e:
            print(f"[runner] preview image not copied: {e}", file=sys.stderr)
            return m.group(0)

    out = []
    for q in questions:
        if isinstance(q, dict) and isinstance(q.get("options"), list):
            q = {**q, "options": [
                {**o, "preview": _PREVIEW_IMG.sub(adopt, o["preview"])}
                if isinstance(o, dict) and isinstance(o.get("preview"), str) else o
                for o in q["options"]]}
        out.append(q)
    return out


def _cleanup_uploads(job_id: str):
    d = os.path.join(config.UPLOAD_DIR, job_id)
    shutil.rmtree(d, ignore_errors=True)


def _prune_uploads():
    """A finished run leaves its screenshots on disk — the turn is in the
    transcript and the dashboard serves them back (/local/attachment) — so
    bound the dir by age instead of deleting each run's images on the spot."""
    cutoff = time.time() - config.UPLOAD_KEEP_DAYS * 86400
    keep = team.owned_uploads()     # what teammates sent: kept till dismissed or expired (team.py)
    try:
        with os.scandir(config.UPLOAD_DIR) as it:
            for e in it:
                if e.is_dir() and e.name not in keep and e.stat().st_mtime < cutoff:
                    shutil.rmtree(e.path, ignore_errors=True)
    except OSError:
        pass


# After the turn's result the claude child lives on only for background work
# (_run_env lifts the CLI's wait ceiling). An agent, workflow, background
# command or monitor reports back into the same process and the model carries
# on (the assistant branch flips the job to running), so a turn waits for
# those. With none of them open (job.bg_tasks, _running_agents) and the child
# quiet this long, the turn is over. A Helper's end counts as activity: it
# wakes the model but adds no event, so the grace also runs from that moment.
BG_SHELL_GRACE = 15.0
# How long a finished turn waits, in silence, on its background commands and
# monitors: the CLI's own ceiling for one background command. It used to be
# BG_SHELL_GRACE for these too (a background dev server pinned its session as
# RUNNING), and every agent that ended its turn to wait for a build or a
# watcher was never woken: the kill took the command with it (apex,
# 2026-11-17, `mystical run-status --wait` stopped 15 s after the result). A
# dev server belongs in the Run tool; one started here holds the session as
# waiting until this cap, its card's Stop, or a turn started over it
# (end_bg_wait). The agent can ask for less (Job.set_bg_cap), never more.
BG_WAIT_CAP = 2 * 3600.0


def _watchdog(job: Job, proc) -> None:
    """Kill a run that has gone silent: no event from the child for the job's
    hang timeout (config.RUN_TIMEOUT unless the run set its own) while nothing
    waits on the user. A busy turn runs for as long as it takes — this is a
    hang detector, not a work cap (the cost brake is the auto-resume cap, see
    _maybe_auto_resume). And end a finished turn whose child is still up with
    nothing left to wake it (BG_SHELL_GRACE), or whose background commands
    have kept it waiting past BG_WAIT_CAP: the CLI takes them down and exits,
    and the turn closes on the result it already has. The grace counts from
    the last event, or from the moment the last Helper (agent or workflow)
    ended: its report wakes the model yet adds no event, and counted from the
    turn's last event the grace killed the woken model before it read the
    report (apex, 2026-11-30). A command the grace took
    down (one the CLI lists in job.bg that the wait never held the turn for) is
    noted in job.bg_ended, and the turn's end tells the session
    (bridge/carry_on.py). At the cap the command's own card decides that
    (_bg_expired_prompt), so the two never both prompt.

    proc is the claude child, or an agent turn's acp.Conn (its poll() never
    reaps; its kill() sweeps the group). It stands down once the turn has
    ended (job.exited): a descendant still holding an agent's stream must not
    get a finished turn timed out and killed.

    Silence is awake time: the monotonic clock stops while the machine sleeps,
    the wall clock jumps. On wall time a closed lid read as a hang -- all 20
    hung kills on the Mac 2026-10-13..20 were sleep, not a stuck child."""
    seen, quiet_since = job.last_at, time.monotonic()
    limit = job.hang_timeout or config.RUN_TIMEOUT
    helpers = 0
    while proc.poll() is None and not job.exited.wait(1.0):
        if job.pending or job.interrupted or job.last_at != seen:
            seen, quiet_since = job.last_at, time.monotonic()
            if job.pending or job.interrupted:
                continue                # waiting on the user, or stopping: not a hang
        idle = job.status != "running" and not (job.runtime or "").startswith("acp:")
        if idle:
            n = (job.session_id and _running_agents(job.session_id)) or 0
            if helpers and not n:
                # A Helper just ended. It adds no event of ours, yet its report
                # wakes the model in this process: the grace counts from here.
                quiet_since = time.monotonic()
            helpers = n
        quiet = time.monotonic() - quiet_since
        waiting = bool(job.bg_tasks) and job.status != "running"
        if (idle and not helpers
                and quiet >= (_bg_cap(job) if waiting else BG_SHELL_GRACE)):
            if not waiting:
                job.bg_ended = [b["desc"] or "one with no description"
                                for b in job.bg.values() if b["type"] != "agent"]
            _bg_expired_prompt(job, _drop_background(job, "expired"))
            proc.terminate()
            job.exited.wait(INTERRUPT_KILL)
            if proc.poll() is None:
                proc.kill()
            return
        if waiting:
            continue                    # a wait, not a hang: BG_WAIT_CAP is its limit
        if quiet >= limit:
            job.timed_out = True
            proc.kill()
            return


def gateway_hook_env(job: Job) -> dict:
    from bridge import gateway
    return gateway.hook_env(job.gateway_token) if job.gateway_token else {}


def _agent_extras(job: AcpJob, sess: dict, cwd: str, env: dict, prompt: str,
                  split: bool = False) -> "tuple":
    """With the EXPERIMENTAL switch on, what an agent turn gets beyond its prompt: the
    gateway, Mystical's instructions (when due), shared skills and the Rivendell push
    check. Returns (the prompt to send, MCP servers). Best-effort: on any failure the
    turn still runs, with the same two notes it always had when it's a first turn.

    split: a provider whose instructions go outside the chat (caps system_prompt:
    Codex's developerInstructions) gets (prompt, servers, pack): the pack apart, always,
    and in the prompt too only when it's due again on a thread that already has one
    (a resumed thread keeps the instructions it started with)."""
    from bridge import gateway, prompt_pack, pushgate, skill_share
    tools: set = set()
    servers: list = []
    try:
        skill_share.sync(cwd)
        if gateway.eligible(sess) and job.store_session_id:
            job.gateway_token = gateway.issue(job.store_session_id)
            servers = [gateway.acp_server(job.gateway_token)]
            tools = gateway.tool_names(sess)
            env.update(gateway.hook_env(job.gateway_token))      # bridge/rules.py's managed hooks
    except Exception as e:  # noqa: BLE001
        print(f"[runner] agent gateway: {e!r}", file=sys.stderr)
    rivendell_on = "list_rivendell_tasks" in tools
    if job.store_session_id:
        try:      # bridge/gitlevel.py layer 2: an agent with no hooks of its own still has git
            env.update(pushgate.git_level_env(*(_git_level_of(job.store_session_id) or (None, None))))
        except Exception as e:  # noqa: BLE001 - the gate never blocks a turn
            print(f"[runner] git level: {e!r}", file=sys.stderr)
    if rivendell_on:
        try:
            env.update(pushgate.env(cwd))
        except Exception as e:  # noqa: BLE001 - the gate never blocks a turn
            print(f"[runner] push gate: {e!r}", file=sys.stderr)
    text = job.prefix + prompt
    from bridge import butler
    role = (butler.NOTE,) if "butler_inspect" in tools else ()
    if split:
        graph = "\n\n".join(p for p in (_graph_pack_for(job.chat_id, cwd), _dream_pack_for(job.chat_id, cwd)) if p)
        pack = prompt_pack.agent_pack(sess, cwd, tools, graph=graph, rivendell=rivendell_on,
                                      extra=(_MYSTICAL_NOTE, _PUSH_NOTE, _GIT_LEVEL_NOTE, _SELF_NOTE, *role))
        if sess.get("agent_session_id") and prompt_pack.needs_pack(sess):
            text = prompt_pack.wrap(pack, text)
        prompt_pack.sent(sess["id"])
        return text, servers, pack
    if prompt_pack.needs_pack(sess):
        graph = "\n\n".join(p for p in (_graph_pack_for(job.chat_id, cwd), _dream_pack_for(job.chat_id, cwd)) if p)
        text = prompt_pack.wrap(prompt_pack.agent_pack(sess, cwd, tools, graph=graph, rivendell=rivendell_on,
                                                       extra=(_MYSTICAL_NOTE, _PUSH_NOTE, *role)), text)
        prompt_pack.sent(sess["id"])
    return text, servers


def _butler_briefing(job: Job, session: dict, prompt: str, force: bool) -> str:
    """Only for the provider. Keep a model's memory out of the owner's journal."""
    try:
        from bridge import butler_continuity
        prefix = butler_continuity.prefix(session, prompt, force=force, current_turn=job.id)
        job.butler_briefed = bool(prefix)
        return prefix
    except Exception as e:  # noqa: BLE001 — journal and tools remain available
        print(f"[butler] briefing: {e!r}", file=sys.stderr)
        return ""


def _multi_agent_turn_start(job: Job, session: dict, cwd: str, model: "str | None", prompt: str) -> None:
    """The EXPERIMENTAL switch's part of starting a turn: a provider switch's history
    and its row, and a direct prompt to a helper going on the channel's log."""
    from bridge import channel, handoff
    try:
        job.prefix, row = handoff.consume(session, cwd, model, job.id)
        if row:
            job.add(row)
        channel.note_direct_prompt(session, prompt)
    except Exception as e:  # noqa: BLE001 - never blocks a turn
        print(f"[runner] multi-agent start: {e!r}", file=sys.stderr)


def _multi_agent_turn_end(job: Job) -> None:
    """...and of ending one. On its own thread: it can start the next agent's turn."""
    from bridge import channel, handoff, prompt_pack
    try:
        if job.gateway_token:
            from bridge import gateway
            gateway.revoke(job.gateway_token)
        if job.store_session_id and job.status == "done":
            handoff.finished(job.store_session_id)
        if job.store_session_id and (job.runtime or "").startswith("acp:"):
            prompt_pack.note_context(job.store_session_id, job.ctx_tokens)
        channel.on_turn_end(job)
    except Exception as e:  # noqa: BLE001
        print(f"[runner] multi-agent end: {e!r}", file=sys.stderr)


def _consume_acp(job: AcpJob, prompt: str, image_paths: list[str], cwd: str,
                 model: "str | None", effort: "str | None",
                 permission_mode: "str | None") -> None:
    """Run this turn on its agent, through its provider's driver (bridge/providers.py:
    acp for Kimi, opencode and Gemini, codex_app for Codex). Preconditions (owner,
    install, account, no Claude model) end it with the reason before anything starts:
    checked here, in the turn, so every caller is covered (safety rule 6). Everything
    after (journaling, finish_turn, the slot) is _run_streaming's finally."""
    agent = job.runtime.split(":", 1)[1]
    p = acp_agents.preset(agent)
    problem = acp_agents.run_problem(p, job.acp_account, job.chat_id, model)
    if problem:
        return acp._fail(job, problem)
    sess = store.get_session(job.store_session_id) if job.store_session_id else None
    job.boot = f"starting {p['label']}"
    _ensure_mystical(cwd)
    agent_sid = (sess or {}).get("agent_session_id")
    env = acp_agents.env_for(p, job.acp_account)
    acct = job.acp_account or ""
    on_session = lambda sid: job.store_session_id and (store.set_session_field(   # noqa: E731
        job.store_session_id, "agent_session_id", sid),
        experimental.enabled() and store.set_native_id(job.store_session_id, agent, acct, sid))
    on_spawn = lambda conn: threading.Thread(target=_watchdog, args=(job, conn), daemon=True).start()  # noqa: E731
    if job.driver is not acp:
        return _consume_codex(job, p, sess, env, acct, prompt, image_paths, cwd, model, effort,
                              permission_mode, agent_sid, on_session, on_spawn)
    text = (_with_images(prompt, image_paths) if agent_sid
            else _MYSTICAL_NOTE + "\n\n" + _PUSH_NOTE + "\n\n" + _with_images(prompt, image_paths))
    mcp_servers: list = []
    if experimental.enabled() and sess:
        text, mcp_servers = _agent_extras(job, sess, cwd, env, _with_images(prompt, image_paths))
    acp.run_turn(
        job, argv=acp_agents.argv(p), env=env, cwd=cwd,
        label=p["label"], login_hint=acp_agents.login_hint(p, job.acp_account),
        auth_method=acp_agents.auth_method(p, job.acp_account),
        text=text, mcp_servers=mcp_servers,
        agent_session_id=agent_sid,
        opts={"model": model, "permission_mode": permission_mode, "effort": effort},
        on_spawn=on_spawn,
        # Never claude_session_id: Claude-only readers must not follow an agent's id.
        on_session=on_session,
        cache=lambda opts, modes, models: acp_agents.remember_options(
            agent, job.acp_account, opts, modes, models))


def _consume_codex(job: AcpJob, p: dict, sess: "dict | None", env: dict, acct: str, prompt: str,
                   image_paths: list, cwd: str, model, effort, permission_mode, agent_sid,
                   on_session, on_spawn) -> None:
    """A Codex turn on `codex app-server` (bridge/codex_app.py). Beyond what an ACP turn
    gets: Mystical's instructions as developerInstructions, the images as images, the git
    level's live hook and the rules on its command line (bridge/codex_hooks.py), and its
    rate limits into the account's meter. The git level (layers 1-2) holds whether or not
    EXPERIMENTAL is on, as it does for Claude."""
    from bridge import codex_app, codex_hooks, prompt_pack, pushgate
    agent = p["id"]
    if job.caps["block"] and not job.caps["native_ask"]:
        # Its hooks read only a deny: ASK becomes a card the git hook waits on (gitlevel._card).
        env["MYSTICAL_GIT_ASK"] = "card"
    text, servers, pack = _with_images(prompt, image_paths), [], None
    if experimental.enabled() and sess:
        text, servers, pack = _agent_extras(job, sess, cwd, env, text, split=True)
    else:
        pack = "\n\n".join((_MYSTICAL_NOTE, _PUSH_NOTE, _GIT_LEVEL_NOTE, _SELF_NOTE))
        if job.store_session_id:
            try:
                env.update(pushgate.git_level_env(*(_git_level_of(job.store_session_id) or (None, None))))
            except Exception as e:  # noqa: BLE001 - the gate never blocks a turn
                print(f"[runner] git level: {e!r}", file=sys.stderr)
    argv = acp_agents.argv(p)
    hooks = {}
    if sess:
        try:
            hooks = codex_hooks.hooks_for(sess)
            if hooks and not codex_hooks.ensure_trust(argv, env, env.get("CODEX_HOME") or "~/.codex"):
                job.add({"type": "log", "src": "codex",
                         "text": "Codex wouldn't trust Mystical's hooks here, so this turn runs without the git "
                                 "level's live check (git's own hooks still hold OFF) and without rules."})
                hooks = {}
        except Exception as e:  # noqa: BLE001 - hooks never block a turn
            print(f"[runner] codex hooks: {e!r}", file=sys.stderr)
            hooks = {}
    sid_of = job.store_session_id

    def limits(snapshot):
        acp_agents.note_usage(agent, acct, snapshot)
        from bridge import provider_usage      # the meters every surface draws
        provider_usage.note(agent, acct or "", snapshot)

    def compacted():
        job.compacted = True
        if sid_of:
            prompt_pack.again(sid_of)

    def fresh(t):
        # A thread that couldn't resume knows nothing of this chat: say so, and the
        # last few turns, the way a provider switch does (bridge/handoff.py).
        if not agent_sid or not sid_of:
            return t
        try:
            from bridge import handoff
            recap = handoff.recap(sid_of, cwd, model, job.id)
            if job.butler_context and sess and not job.butler_briefed:
                t = _butler_briefing(job, sess, prompt, force=True) + t
            return recap + t
        except Exception as e:  # noqa: BLE001
            print(f"[runner] codex recap: {e!r}", file=sys.stderr)
            return t

    codex_app.run_turn(
        job, argv=[*argv, *codex_hooks.cli_args(hooks)], env=env, cwd=cwd,
        label=p["label"], login_hint=acp_agents.login_hint(p, job.acp_account),
        text=text, mcp_servers=servers, instructions=pack,
        images=[i for i in image_paths or []], agent_session_id=agent_sid,
        opts={"model": model, "permission_mode": permission_mode, "effort": effort},
        on_spawn=on_spawn, on_session=on_session, on_limits=limits, on_compacted=compacted,
        on_fresh=fresh, writable=_git_roots(job.store_session_id, cwd),
        cache=lambda opts, modes, models, extra=None: acp_agents.remember_options(
            agent, job.acp_account, opts, modes, models, extra=extra))


def _git_roots(store_session_id: "str | None", cwd: str) -> list:
    """The repo's git dirs, for an agent sandbox that keeps .git read-only (Codex's
    workspace-write), when this chat's git level lets a commit happen at all: the level and
    its hooks are the gate on commits, so a commit it allows (or a card allowed) can write.
    At OFF, or outside a repo: none, and the sandbox stays one more no."""
    from bridge import gitlevel
    where = _git_level_of(store_session_id)
    if not where or gitlevel.resolve(*where)[0] == "off":
        return []
    try:
        out = subprocess.run(["git", "-C", cwd, "rev-parse", "--path-format=absolute", "--git-dir",
                              "--git-common-dir"], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return []
    if out.returncode != 0:
        return []
    return list(dict.fromkeys(ln.strip() for ln in out.stdout.splitlines() if ln.strip()))


def _stops_held(job: Job) -> bool:
    """A paired device's Retro that may not run here any more (bridge/retro_hold.py): its turn ends here, its
    child never started."""
    if job.hold is None:
        return False
    try:
        job.hold.check(job.cwd)
        return False
    except retro_hold.Held as e:
        job.hold.failed(e)
        job.refusal = job.error_msg = str(e)        # a refused turn is never resumed
        job.add({"type": "error", "message": str(e)})
        job.status = "error"
        return True


def _stops_moved(job: Job) -> bool:
    """A device's message whose chat, folder or access changed since it was shown where it runs
    (bridge/run_target.py): its turn ends here, its child never started."""
    if job.target is None:
        return False
    try:
        job.target.check(job.cwd)
    except run_target.Refused as e:
        job.refused, job.refusal, job.error_msg = e, str(e), str(e)     # a refused turn is never resumed
        job.add({"type": "error", "message": str(e)})
        job.status = "error"
    else:
        if job.target.settle:
            job.target.settle()
        # What it was read as was about this start: the turn may change the very page, and another can follow it.
        # Its place, its device and (run_target.Kept) its settings go on counting for what it sets going.
        job.target.only_if, job.target.cut = None, ""
    job.placed.set()
    return job.refused is not None


def _stops(job: Job) -> bool:
    """Asked last, right before the child starts. A turn is held by one of the two at most."""
    return _stops_held(job) or _stops_moved(job)


def _run_streaming(job: Job, prompt: str, image_paths: list[str], cwd: str,
                   model: str | None = None, effort: str | None = None,
                   permission_mode: str | None = None, ponytail: str | None = None):
    proc = None
    mcp_dir = None
    job.cwd = cwd
    job.boot_t0 = time.monotonic()   # the turn starts here, after any wait for the session's last
    try:
        if job.refusal:
            job.error_msg = job.refusal
            job.add({"type": "error", "message": job.refusal})
            job.status = "error"
            if job.hold:
                job.hold.failed(retro_hold.Held("the Butler's account or settings don't let it start a turn"))
            return
        if (job.runtime or "").startswith("acp:"):
            if _stops(job):
                return
            _consume_acp(job, prompt, image_paths, cwd, model, effort, permission_mode)
            return
        full_prompt = job.prefix + _with_images(prompt, image_paths)
        gateway_def, rule_hooks, policy_denied, policy_on = None, None, None, ()
        if experimental.enabled() and job.store_session_id and not (job.skip_pack or job.locked):
            from bridge import gateway, rules, tool_policy
            sess_row = store.get_session(job.store_session_id)
            if gateway.eligible(sess_row):
                job.gateway_token = gateway.issue(job.store_session_id)
                gateway_def = gateway.server_def(job.gateway_token)
                rule_hooks = rules.claude_hooks(sess_row)
                policy_denied = tool_policy.claude_denied(sess_row.get("project"), sess_row)
                policy_on = tuple(t for t in _SESSION_DENIED if tool_policy.lookup(
                    "tool", t, "claude", sess_row.get("project"), sess_row)[0] is True)
        # The gap before the first token is two waits, and an empty stream makes
        # both read as a hang. Name whichever one we are actually in: the health
        # check only blocks while the cache is still cold (see toolsets.warm).
        from bridge import toolsets  # local: toolsets imports runner
        job.boot = ("checking configured MCP servers"
                    if job.store_session_id and not toolsets.ready() else None)
        denied = (profiles.tools_for(store.get_session(job.store_session_id))
                  if job.store_session_id else None)
        if job.mcp_on:
            # On for this turn only — the session's own toggles are not written.
            denied = [r for r in (store.default_disabled_tools() if denied is None else denied)
                      if r != f"mcp__{job.mcp_on}"]
        if policy_denied is not None and denied:
            # A chat-level ON in Agent Tools beats the chat's own off switch and the default list.
            from bridge import tool_policy
            denied = [r for r in denied if tool_policy.lookup(
                "tool", r, "claude", sess_row.get("project"), sess_row)[0] is not True]
        git_level = None if job.skip_pack or job.locked else _git_level_of(job.store_session_id)
        # A Butler chat (bridge/butler.py) manages the others: no editing tools, and its note.
        from bridge import butler as _butler  # local: butler reaches runner lazily
        is_butler = bool(job.store_session_id) and not (job.skip_pack or job.locked) \
            and _butler.is_butler_id(job.store_session_id)
        if is_butler:
            denied = [*(denied if denied is not None else store.default_disabled_tools()),
                      *[t for t in _butler.DENIED if t not in (denied or [])]]
        cmd = _base_cmd(full_prompt, job.chat_id, stream=True, interactive=True,
                        model=model, effort=effort, permission_mode=permission_mode,
                        claude_session_id=job.resume_id, cwd=cwd,
                        new_session=job.new_session, disabled_tools=denied,
                        autocompact=store.get_autocompact(job.store_session_id)
                        if job.store_session_id else None,
                        skip_pack=job.skip_pack, gateway=gateway_def, rule_hooks=rule_hooks,
                        policy_denied=policy_denied, computer=_computer_session(job), policy_on=policy_on,
                        run_mcp=job.mcp_servers, git_level=git_level, locked=job.locked, butler=is_butler)
        if "--mcp-config" in cmd:
            # Its file holds tokens (see _mcp_config); it goes with the child.
            mcp_dir = os.path.dirname(cmd[cmd.index("--mcp-config") + 1])
        # Savers (bridge/savers.py): every ON one, and each TRIAL this session drew.
        saving = set() if job.skip_pack or job.locked else savers.for_run(job.store_session_id)
        # Its Output style (bridge/outputstyles.py): a lit flow's, else the session's own as it
        # is now, and only in a chat you drive. shortcut: a limit park's resume and a login
        # handover run the session's own, not a lit flow's; carry job.style there if that bites.
        sess = store.get_session(job.store_session_id) if job.store_session_id else None
        style = ((job.style or profiles.effective(sess)["style"])
                 if sess and outputstyles.attended(sess) and not (job.skip_pack or job.locked) else None)
        env = {**_run_env(ponytail, job.account_slot, resume_cut=job.native_resume),
               **savers.env(saving),
               **(gateway_hook_env(job) if rule_hooks else {}),
               **(_git_level_env(git_level))}
        cmd = _one_settings(cmd + job.extra_args + savers.settings_args(saving)
                            + (["--settings", json.dumps({"outputStyle": style})] if style else []))
        if _stops(job):       # last: building all that can take seconds
            return
        try:
            proc = subprocess.Popen(cmd, cwd=cwd, stdin=subprocess.PIPE,
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                    text=True, bufsize=1,
                                    env=_locked_env(env) if job.locked else env)
        except FileNotFoundError:
            job.add({"type": "error", "message": "`claude` not found on PATH."})
            job.status = "error"
            return
        job.proc = proc
        # A model/mode pick made while the argv was being built: ahead of the
        # prompt, so the turn starts on it.
        job.release_held()
        # Claude is up but still building its context — connecting MCP servers and
        # loading the transcript — which is most of the wait on a resumed session.
        job.boot = "starting Claude"

        # Drain stderr continuously: a child that writes more than the OS pipe
        # buffer mid-run would otherwise block against our unread pipe while we
        # block on stdout — deadlock. Keep a tail for error reporting, and put the
        # first lines in the transcript: normally the child says nothing here, so
        # anything it does say (a dying MCP server, --debug output) is the reason
        # a turn went strange, and it used to be visible only if the run died.
        stderr_tail: list[str] = []
        stderr_logged = 0

        def _drain_stderr():
            nonlocal stderr_logged
            try:
                for eline in proc.stderr:
                    stderr_tail.append(eline)
                    if len(stderr_tail) > 50:
                        del stderr_tail[:-50]
                    if stderr_logged < _STDERR_LOG_MAX and eline.strip():
                        stderr_logged += 1
                        job.add({"type": "log", "src": "stderr",
                                 "text": eline.rstrip()[:_LOG_MAX]})
            except (ValueError, OSError):
                pass

        drain = threading.Thread(target=_drain_stderr, daemon=True)
        if proc.stderr is not None:
            drain.start()

        # Watchdog: kill the run only if it goes *silent* for RUN_TIMEOUT — no
        # event from the child while nothing waits on you. Work never counts,
        # however long; a hang does.
        threading.Thread(target=_watchdog, args=(job, proc), daemon=True).start()

        if job.native_resume:
            # Nothing to deliver: the CLI picks the cut turn up on its own, or
            # goes idle (declined). RESUME_WAIT covers a CLI that says nothing.
            job.resume_state = "waiting"
            job._resume_timer = threading.Timer(RESUME_WAIT, _resume_declined, args=(job,))
            job._resume_timer.daemon = True
            job._resume_timer.start()
        else:
            # Deliver the prompt on stdin as a stream-json user message.
            wrote = job._write_stdin({"type": "user",
                                      "message": {"role": "user", "content": full_prompt}})
            if wrote and job.hold:
                job.hold.mark("delivered")

        assert proc.stdout is not None
        answered = False
        for line in proc.stdout:
            line = line.strip()
            if not line:
                continue
            try:
                d = json.loads(line)
            except json.JSONDecodeError:
                continue
            if d.get("type") == "control_request":
                _handle_control_request(job, d)
                continue
            _handle_event(job, d)
            t = d.get("type")
            # Not the empty no-op a replayed notice gets (see _handle_event's
            # init): our prompt runs after it and answers its cards over stdin.
            # A lone one is ended by _watchdog's shell grace instead.
            answered = answered or (t == "result" and bool(d.get("num_turns") or d.get("result")))
            if answered and (t == "result" or d.get("subtype") == "session_state_changed") \
                    and not job.bg and not job.bg_tasks and job.cli_state in (None, "idle"):
                # Turn over: close stdin so the stream-json process exits (it
                # otherwise stays alive awaiting more input). Only once the CLI
                # is idle with no background task out: one that reports wakes
                # the model in this process, even straight after the result,
                # and the woken turn asks over stdin -- closed, its
                # AskUserQuestion failed with "Stream closed" (CLI 2.1.319). A
                # CLI without state events (cli_state None) ends on its result.
                # The open stdin is also how a background command's card stops
                # it (Job.background) and how a message reaches this process
                # without ending it (steer). A wait nothing wakes is ended by
                # _watchdog.
                job.close_stdin()
            elif answered and (t == "result" or d.get("subtype") == "session_state_changed") \
                    and _kept(job) and not job.followup:
                # Answered, its child kept for background work: what's queued
                # goes in now rather than when the last Helper ends.
                _offer_queue(job)
        proc.wait()

        if job.resume_state == "declined" and job.status == "running":
            job.status = "done"       # not a failure: the turn's card offers the nudge
        if job.interrupted:
            # Stopped by the user (graceful interrupt or kill): finalize cleanly
            # and mark the turn so the transcript shows it was stopped.
            if job.status == "running":
                job.status = "done"
            job.add({"type": "stopped"})
        elif job.status == "running":
            # No terminal result event — surface the timeout / stderr / exit code.
            # Unless the bridge's own stop took the child down: then say nothing,
            # so the turn boot recovery resumes reads INTERRUPTED, not CRASHED.
            if job.timed_out or not _stopping(proc.returncode):
                if drain.is_alive():      # the reader can be behind the exit: its last words are the reason
                    drain.join(_LAST_WORDS_S)
                if job.timed_out:
                    msg = f"⏱️ No output for {(job.hang_timeout or config.RUN_TIMEOUT) // 60} min — killed as hung."
                else:
                    msg = _died(proc.returncode, "".join(stderr_tail))
                job.error_msg = msg
                job.add({"type": "error", "message": msg})
            job.status = "error"
    except Exception as e:  # noqa: BLE001
        job.add({"type": "error", "message": str(e)})
        job.status = "error"
    finally:
        if job._interrupt_timer:
            job._interrupt_timer.cancel()
        if job._resume_timer:      # the run is over: a CLI that died silent is an error, not declined a minute later
            job._resume_timer.cancel()
        # Never leave the finally with the child alive: the run slot is released
        # below, and a second --resume against a still-running claude would
        # corrupt its session transcript. Normal exits reaped already; this is
        # the exception/error path's safety net.
        if proc is not None:
            try:
                if proc.poll() is None:
                    proc.kill()
                proc.wait(timeout=5)
            except (OSError, ValueError, subprocess.TimeoutExpired):
                pass
        # Read back off argv, so held to the one shape _mcp_config makes: nothing
        # else on a command line is ever rmtree'd.
        if mcp_dir and os.path.basename(mcp_dir).startswith("mystical-mcp-"):
            # ponytail: a run cut off by the bridge's own death (killed outright,
            # or its interpreter exiting before this thread gets here) leaves its
            # dir in /tmp: 0700, readable only by this user, wiped at boot. Sweep
            # mystical-mcp-* at startup if that ever matters.
            shutil.rmtree(mcp_dir, ignore_errors=True)
        if job.elapsed is None:
            job.elapsed = int(time.time() - job.started)
        restart_killed = _restart_killed(job)   # freeze: the flag can flip mid-finally
        if job.store_session_id:
            if job.session_id:
                store.set_claude_session_id(job.store_session_id, job.session_id)
            if job.ctx_tokens:
                # Also on a killed/timed-out turn: the last request's fill is still
                # what the next one resumes into.
                store.set_ctx_tokens(job.store_session_id, job.ctx_tokens)
            # Also on a killed turn: what it spent before dying was still spent,
            # and a capped turn is exactly the one worth accounting for.
            store.set_turn_tokens(job.id, job.tokens)
            if job.butler_context:
                try:
                    from bridge import butler_continuity
                    dropped = job.prior_context and job.ctx_tokens and job.ctx_tokens < job.prior_context * 0.6
                    butler_continuity.observed(job.store_session_id, job.compacted, job.status == "done",
                                                shrank=job.context_shrank or bool(dropped))
                except Exception as e:  # noqa: BLE001 — no memory error should hold the run slot
                    print(f"[butler] context: {e!r}", file=sys.stderr)
            if not restart_killed:   # else leave 'running' for boot recovery to resume
                # Answered, but the restart took the background command that was to wake it: the row
                # stays 'running' so boot recovery finds it and tells the chat (recovery.STOPPED).
                waiting = job.status == "done" and not job.interrupted and bool(cut_wait(job.events)) \
                    and _stopping(proc.returncode if proc is not None else None)
                _stored()    # before the end is: an ended turn without its error reads as a restart's cut, anywhere it is shown
                store.finish_turn(job.id, "running" if waiting else job.status, job.cost, job.elapsed)
                savers.check_done()   # a trial that just got its sessions says so
                if job.status == "error":
                    reports.turn_ended(job)   # a CRASHED turn, on a team install
        job.clear_pending()
        job.close_stdin()
        _prune_uploads()
        if job.store_session_id:
            state.release_run(job.store_session_id)
            # The session's run slot is now free: let the preview queue mark this
            # item done/failed and start the next queued prompt. Best-effort.
            # Not for a turn a restart killed: its item must reach the persisted
            # queue still "running", which the reload re-queues (PreviewQueue._load).
            if not restart_killed:
                paths.end_turn_step(job)   # first: the prompt the queue starts next may start another flow
                try:
                    from bridge import queue_manager
                    queue_manager.notify_job_done(
                        job.store_session_id, job.id, job.status,
                        job.result, job.cost, job.elapsed, error=job.error_msg, unsent=run_target.no_start(job))
                except Exception:  # noqa: BLE001 — never let the queue break a run
                    pass
        job.exited.set()
        if experimental.enabled() and not restart_killed:
            threading.Thread(target=_multi_agent_turn_end, args=(job,), daemon=True).start()
        resumed = _after_turn(job, cwd, effort, restart_killed)
        if not restart_killed:
            from bridge import spinoff_follow  # local import: runner<->* cycle
            spinoff_follow.turn_ended(job, resumed)   # a spin-off that stopped: its source chat hears
            from bridge import butler  # local import: runner<->* cycle
            butler.turn_ended(job, resumed)           # a Butler's task that stopped: its Butler hears
        if not job.interrupted and job.status == "done" and job.store_session_id:
            _graph_refresh_after_turn(job.chat_id, cwd)
        if not job.interrupted and not resumed and not restart_killed:
            # In a thread: a ping can sit on the network, and teardown shouldn't wait.
            threading.Thread(target=_announce_end, args=(job,), daemon=True).start()
        if job.store_session_id and job.status == "done":
            _sess = store.get_session(job.store_session_id)
            if _sess:
                from bridge import learn, titler  # local import: runner<->* cycle
                titler.kick(job.chat_id, _sess, job.id)   # retry if the start call missed
                learn.kick(job.chat_id, _sess, job.id)


_FULL_PERM_ORIGINS = {"dashboard", "miniapp"}


def _surface_default_permission(origin: str | None) -> str | None:
    """New sessions from the desktop dashboard / Mini App default to full autonomy."""
    return config.NEW_SESSION_PERMISSION_MODE if origin in _FULL_PERM_ORIGINS else None


def _adopt_native(session: dict, origin: str | None) -> None:
    """Move a session that started in VSCode/terminal under the bridge's store on
    its first continuation: import its JSONL transcript once (so the full prior
    history renders from the store next to new turns), give it the continuing
    surface's permission posture and its project's Claude profile (it is new
    to the bridge, and its history is Claude's), and mark it bridge-origin.
    Resume continuity (claude_session_id) and cwd are preserved."""
    path = transcript_jsonl.find_transcript(session.get("claude_session_id"))
    if path:
        data = transcript_jsonl.parse_jsonl(path)
        store.import_transcript(session["id"], data["turns"], data["events"])
    if not session.get("permission_mode"):
        store.set_permission_mode(session["id"], _surface_default_permission(origin))
    if not session.get("profile_id"):
        store.set_session_field(session["id"], "profile_id",
                                profiles.claude_default(session["project"]))
    store.set_origin(session["id"], "bridge")


def _resolve_session(chat_id: int, project_dir: str, *, session_id: str | None,
                     permission_mode: str | None, origin: str | None,
                     profile_id: str | None = None) -> dict:
    """Resolve/create the session row. A new one is bound to the profile the
    caller named, else its project's default; a bound one gets no seeded mode,
    so the profile's applies (spec: Creation and switching)."""
    project = rel(project_dir)
    pid = profile_id if profiles.get(profile_id) else profiles.project_default(project)
    return store.ensure_session(
        chat_id, project, session_id, origin=origin, cwd=project_dir,
        permission_mode=permission_mode or (None if pid else _surface_default_permission(origin)),
        profile_id=pid)


def _resolve_run_context(chat_id: int, project_dir: str, *, session_id: str | None,
                         permission_mode: str | None, origin: str | None):
    """Resolve the session then its cwd + permission in one shot (the split-free
    path used outside the concurrent run loop, e.g. tests)."""
    session = _resolve_session(chat_id, project_dir, session_id=session_id,
                               permission_mode=permission_mode, origin=origin)
    return _finalize_run_context(session, project_dir,
                                 permission_mode=permission_mode, origin=origin)


def _finalize_run_context(session: dict, project_dir: str, *,
                          permission_mode: str | None, origin: str | None):
    """Once the session's run slot is held, finish resolving the cwd + permission
    to run it with (adopting a native session into the store on first continuation
    — done under the lock so two surfaces can't double-import). Returns
    (session, cwd, permission_mode)."""
    if session.get("origin") in ("vscode", "terminal"):
        _adopt_native(session, origin)
        session = store.get_session(session["id"])
    cwd = session.get("cwd")
    if not cwd and session.get("claude_session_id"):
        path = transcript_jsonl.find_transcript(session["claude_session_id"])
        cwd = transcript_jsonl.recover_cwd(path) if path else None
    cwd = cwd or project_dir
    # A stored cwd can be a git worktree that was later removed; spawning there
    # raises FileNotFoundError (which the bridge misreports as "`claude` not found
    # on PATH"). Fall back to the tree the session moved into while it is still
    # there (its own project folder may be that removed tree), else to its own
    # project folder. Never to the caller's: that is the project the composer has
    # open, another project's folder when this one's is gone (2026-11-05: nr-kantoor
    # moved, and its session's turn ran in osanwe). Nothing of its own left: None,
    # and start_streaming_job refuses the run (FOLDER_GONE).
    if not os.path.isdir(cwd):
        wt = session.get("work_cwd")
        own = os.path.realpath(os.path.join(config.BASE_PATH, (session.get("project") or "").lstrip("/")))
        cwd = (wt if wt and os.path.isdir(wt)
               else own if within_base(own) and os.path.isdir(own) else None)
    if cwd and not session.get("cwd"):
        store.set_cwd(session["id"], cwd)
    return session, cwd, permission_mode or profiles.effective(session)["permission_mode"]


FOLDER_GONE = ("This session's folder is gone: {where}. Move it to one of your projects first "
               "(right-click it in the sidebar ▸ Move to project…), then send again.")


def start_streaming_job(chat_id: int, prompt: str, image_paths: list[str],
                        project: str | None = None, job_id: str | None = None,
                        model: str | None = None, effort: str | None = None,
                        permission_mode: str | None = None,
                        session_id: str | None = None,
                        profile_id: str | None = None,
                        origin: str | None = None, ponytail: str | None = None,
                        account_slot: int | None = None,
                        runtime: str | None = None,
                        mcp_on: str | None = None,
                        mcp_servers: dict | None = None,
                        extra_args: list[str] | None = None,
                        hang_timeout: float | None = None,
                        skip_pack: bool = False,
                        locked: bool = False,
                        native_resume: bool = False,
                        flow: str | None = None, flow_by: str | None = None, bold: bool = False,
                        sent_by: str | None = None, sent_why: str | None = None,
                        style: str | None = None,
                        said_at: "float | str | None" = sender.NOW,
                        hold: "retro_hold.Hold | None" = None, may=None,
                        target: "run_target.Bound | None" = None,
                        cause: "str | None" = None,
                        only_session=None) -> Job | None:
    """Acquire the busy lock and start a streaming run. Returns None if busy.

    Resolves (or creates) the store session and runs it in the session's own cwd
    with its own model and permission posture (an explicit model/permission_mode
    wins for this run and is not written back); --resume continuity comes from
    that session's claude_session_id. `origin` marks where a newly-created
    session started; `profile_id` binds a newly-created session to that profile
    (else its project's default). A bound session's model/effort/permission and
    Claude account follow the profile wherever the caller leaves them unset; a
    profile whose account slot is gone or disabled refuses the run (job.refusal)
    instead of silently running on another login.

    account_slot picks which Claude login runs the turn (None = the ambient one,
    or the bound profile's); another login than the profile's moves the session
    to that login's profile (profiles.follow_account), so the next turn stays
    there. runtime is set instead when a fallback-ladder free
    agent takes over. Both are recorded on the turn so the transcript shows what
    produced it. A profile on another agent makes it runtime 'acp:<agent>': an
    AcpJob with that profile's account in job.acp_account, and no claude
    session id minted for it. Such a session never runs on a Claude account,
    even one the caller names: that refuses the run.

    hang_timeout caps the silence the watchdog allows this run (None = RUN_TIMEOUT).

    sent_by / sent_why go on the turn row (store.start_turn): who sent a prompt you
    didn't type ('telegram', 'miniapp', 'mystical:<kind>') and the sender's why.

    said_at: when the prompt was taken in, for one that waited in a queue (bridge/sender.py).

    hold is a paired device's Retro held to where it was sent (bridge/retro_hold.py): there, or Held is
    raised and nothing starts. `project` is left out then: the hold has the folder.

    target holds a device's message to where it was shown to run (bridge/run_target.py): only the very
    session it names, only in that folder or on that machine, else it raises run_target.Refused
    and nothing starts. `project` is left out then: the target has the folder.

    cause is the turn that set this one going by itself, "" for none (run_target.follow_on): what a held
    message leads to is held as it was, whatever ran in between.

    only_session: a paired device's `run`, held to the one chat it names (dashboard/server._Paired). Called
    before anything here touches a chat: it answers with that chat's row, its login and git level written,
    or raises run_target.Refused. Never the project's latest or a new one.
    On another machine that goes for its session there too, once it has one (node_run._run).

    native_resume is boot recovery's run of a turn a restart cut: `prompt` is only
    the turn row's marker (recovery.CONTINUED), nothing is sent, and Claude Code
    carries the cut turn on by itself or declines (Job.resume_state).

    skip_pack runs it as _base_cmd's internal one-shot: no context pack, no tools and
    no MCP servers at all, for a prompt that carries untrusted text and needs no tools
    (a Rivendell meeting's notes). Such a turn that dies is not resumed: the resume
    would run with tools, and its caller has already taken the failure.

    locked is for a prompt that carries untrusted text and needs tools (a Rivendell
    job made from a client's comment): the tools in locked_settings' allow list in
    permission mode dontAsk, inside Claude Code's sandbox with no network, no MCP,
    no packs or hooks, and an env with nothing but what the run needs (_locked_env).
    bypassPermissions is never used for it: under it the sandbox lets any network
    request through. Only Claude Code has the sandbox, so a session on another agent,
    or on a paired machine, refuses the run. Never resumed, like skip_pack.

    may: asked once the slot is held and before anything of the turn is kept or started,
    here or on a paired machine. False: no turn, None. For a sender whose access can end
    while the wait below runs (the dashboard's _run, for a paired device).

    Claims only THIS session's run slot, so a run in another project/session keeps
    going; returns None only if `may` says no, this very session already has an in-flight turn,
    or once the bridge is going down."""
    if state.shutting_down:
        # _shutdown stops the children it can see: a claude spawned now would
        # miss that, and outlive an in-place re-exec beside its resumed session.
        return None
    said_at = sender.stamp(said_at)
    if hold is not None:
        session = hold.check(begin=True)     # before anything here touches the chat
        project_dir = hold.folder
    elif target is not None:
        at = target.check()          # before anything here touches the chat
        if run_target.busy(target.sid):
            return None
        project_dir, session = at.folder or config.BASE_PATH, at.session     # on another machine: not used
    else:
        project_dir = project or state.project_dir(chat_id)
        session = only_session() if only_session else _resolve_session(
            chat_id, project_dir, session_id=session_id, permission_mode=permission_mode,
            origin=origin, profile_id=profile_id)
    if not skip_pack and (store.parse_job(session.get("job")) or {}).get("untrusted"):
        # A Rivendell session on a client's words (bridge/rivendell.py marks it): every
        # turn of it runs locked, whoever sends it, since its transcript holds that text.
        locked = True
    from bridge import node_run  # local import: node_run reaches this module
    # A device's message led to this one: only where that ran. Asked before anything of another turn ends for it.
    kept = run_target.follow_on(session["id"], cause, sent_by, prompt, native_resume) if target is None else None
    held = kept.why() if kept else None
    if (up := stays_up(session["id"])) is not None and (target or kept) and not held \
            and not native_resume and node_run.remote_of(session):
        try:
            (target or kept).check_there(busy_ok=True)      # that machine too, before its command is ended
        except run_target.Refused as e:
            if target is not None:
                raise
            held = str(e)
    if held and up is not None:
        return _held_back(session, chat_id, job_id, sent_by, kept, held)
    if up is not None and target is not None and target.only_if:
        return None         # that turn isn't finished, and its command isn't ended for this one
    end_bg_wait(session["id"])      # a turn waiting on background commands gives way
    if not state.acquire_run(session["id"], chat_id):
        return None
    try:
        if may and not may():
            state.release_run(session["id"])
            return None
        if hold is not None:
            session = hold.check()      # again with the slot held: nothing else starts a turn here now
        if target is not None:
            session = target.check().session        # the same
        held = held or (kept.why() if kept else None)
        target = target or kept
        if not native_resume and not held and node_run.remote_of(session):
            # This chat's turns run on a paired node: the node runs it, this machine
            # keeps the chat (bridge/node_run.py). The slot is node_run's from here.
            # Not boot recovery's resume of a turn cut here: that turn was this machine's.
            # What the pickers here show, profile knobs included (node_run.shown_knobs):
            # the row's own columns alone left a profile's mode and model behind.
            shown = node_run.shown_knobs(session)
            return node_run.start(
                chat_id, session, prompt, image_paths, job_id=job_id,
                model=model or shown["model"], effort=effort or shown["effort"],
                permission_mode=permission_mode or shown["permission_mode"],
                sent_by=sent_by, sent_why=sent_why, skip_pack=skip_pack or locked, said_at=said_at,
                **({"target": target} if target is not None else {}),
                **({"only_session": True} if only_session else {}))
        if held:
            cwd, perm = config.BASE_PATH, permission_mode      # bookkeeping only, as `gone` below
        else:
            session, cwd, perm = _finalize_run_context(
                session, project_dir, permission_mode="dontAsk" if locked else permission_mode, origin=origin)
            held = kept.why(cwd or "") if kept else None
        if target is not None and not kept:
            target.check(cwd or "")      # no fallback folder for this one
        if hold is not None:
            hold.check(cwd or "")       # nor for this one
            hold.mark("starting")
        gone = cwd is None
        if gone:
            cwd = config.BASE_PATH      # bookkeeping only (the turn's sha): a refused run spawns nothing
        # The session's own model unless the caller brought one: the /run routes
        # save theirs to the row; internal callers (Rivendell, goals)
        # run theirs without writing it. Neither = no --model, the CLI default.
        # Same for effort/account: the profile only fills what the caller didn't
        # bring, and never overrides an explicit account_slot/runtime (an agent
        # session refuses one instead, below).
        eff = profiles.effective(session)
        model = model or eff["model"]
        effort = effort or eff["effort"]
        refusal = profiles.refusal(eff, chat_id) if account_slot is None and runtime is None else None
        if account_slot is None and runtime is None and not refusal:
            account_slot = profiles.claude_slot(eff)
        if eff["agent"] != profiles.CLAUDE:
            # Its own agent or nothing: a caller's Claude account (or another
            # runtime) would mint a claude id beside the agent's history.
            if account_slot is not None or runtime not in (None, f"acp:{eff['agent']}"):
                refusal = profiles.claude_account_refusal(eff["agent"])
            account_slot, runtime = None, f"acp:{eff['agent']}"
        if team.refusal(session.get("origin")):
            # A teammate's device run or a session a teammate sent (bridge/device_view.py,
            # bridge/team.py): read only, on every account.
            refusal, account_slot = team.refusal(session.get("origin")), None
        if kept and not held:
            held = kept.starts(model, effort, perm, account_slot, runtime)
        if held:
            refusal, account_slot = held, None
        if target is not None and target.only_if:
            target.only_if.starts(model, effort, perm, account_slot)
        if gone and not refusal:
            home = os.path.expanduser("~")
            where = session.get("cwd") or session.get("project") or "?"
            refusal = FOLDER_GONE.format(where="~" + where[len(home):] if where.startswith(home + os.sep) else where)
        if account_slot is not None:
            profiles.follow_account(session, account_slot)
        is_acp = (runtime or "").startswith("acp:")
        if locked and is_acp and not refusal:
            refusal = LOCKED_ON_AGENT
        job = (AcpJob if is_acp else Job)(job_id or uuid.uuid4().hex, chat_id, session["id"])
        job.model = model
        job.origin = session.get("origin")
        job.refusal = refusal
        if is_acp:
            job.acp_account = eff["account"]   # and never a minted claude id
        elif not refusal:
            # A brand-new session's id is minted and PERSISTED here (before the
            # child spawns). Skipped on a refusal: nothing will ever adopt it, so
            # persisting it would brick the next (post-fix) attempt into
            # --resume-ing a transcript that was never created.
            job.resume_id, job.new_session, job.fork = _claim_session_id(
                session["id"], session["claude_session_id"])
        job.account_slot = account_slot
        # A tree an earlier turn moved onto, while it is still there (_session_brief's rule).
        wt = session.get("work_cwd")
        job.work_cwd = wt if wt and os.path.isdir(wt) else None
        job.mcp_on, job.extra_args = mcp_on, list(extra_args or [])
        job.mcp_servers = dict(mcp_servers or {})
        job.skip_pack = skip_pack
        job.locked = locked
        job.style = style
        job.hold = hold
        job.target = target
        job.native_resume = native_resume and not is_acp
        if runtime is None and account_slot and account_slot != accounts.DEFAULT_SLOT:
            runtime = f"claude:{account_slot}"
        job.runtime = runtime
        job.hang_timeout = hang_timeout
        _register(job)
        if flow and not refusal and not is_acp:   # the box's flow starts with this turn, queued or not
            prompt = paths.start_flow(session["id"], flow, flow_by or "you", prompt, bold)
            # BUILD with its grill off moved the session onto a branch of its own: this turn runs there.
            moved = (store.get_session(session["id"]) or {}).get("cwd")
            if moved and moved != cwd and os.path.isdir(moved):
                cwd, job.work_cwd = moved, None
        # A session CONTINUE HERE made from a teammate's: their turns are on screen, not in
        # Claude, so its runs carry them until one of yours has finished (bridge/team.py seed).
        run_prompt = prompt
        if not refusal and not is_acp:
            note, extra = team.seed(session["id"], job.id)
            if note:
                run_prompt, image_paths = f"{prompt}\n\n{note}", list(image_paths) + extra
        if not refusal:
            try:
                from bridge import spinoffs   # what you spun off from here since: its agent leaves it alone
                from bridge import butler_recs   # and what you did with a Butler's recommendations
                told = "\n\n".join(filter(None, (spinoffs.pop_line(session["id"]), butler_recs.pop_line(session))))
            except Exception as e:  # noqa: BLE001 — never holds a turn up
                print(f"[runner] spin-offs line: {e!r}", file=sys.stderr)
                told = ""
            if told:
                run_prompt = f"{run_prompt}\n\n{told}"
        job.sent_by = sent_by
        if job.target is not None:
            run_target.keep(session["id"], job.id, job.target)
        store.start_turn(session["id"], job.id, prompt,
                         [os.path.basename(p) for p in image_paths], model=model,
                         runtime=runtime, sha=git.head_sha(cwd),
                         effort=effort or "auto", permission_mode=perm,
                         sent_by=sent_by, sent_why=sent_why, said_at=said_at)
        if not held:     # one refused for its place or device is only said: it takes nothing from other turns
            from bridge import titler  # local import: runner<->* cycle
            titler.kick(chat_id, session, job.id)
            from bridge import butler, timed_waits
            ends = timed_waits.ended_by(sent_by)    # not its Butler's message or a check's verdict: it still waits
            if ends:
                waits.drop(session["id"])   # a new turn here ends its wait; Claude can wait again
            butler.turn_began(session["id"], prompt, sent_by)    # the same for its checks; a Butler may need to hear
            if ends and experimental.enabled():
                timed_waits.drop(session["id"])     # same rule for wait_for
            limits.clear_credits(session["id"])   # ...and a credits stop: you chose what's next
            savers.assign(session["id"])          # a new session draws its half of each trial
            from bridge import goals  # local import: runner<->* cycle
            goals.on_user_turn(session["id"], prompt)   # your reply re-arms a blocked goal
            paths.on_turn_start(session["id"], prompt)  # a typed flow command joins its path
        _ensure_journal_thread()
        if experimental.enabled() and not refusal:
            _multi_agent_turn_start(job, session, cwd, model, prompt)
        if not refusal:
            # Turns this chat ran on another machine since its last one here.
            job.prefix += node_run.local_prefix(session, job.id)
        if experimental.enabled() and session.get("butler") and not (refusal or skip_pack or locked):
            job.butler_context = True
            job.prior_context = session.get("ctx_tokens")
            job.prefix += _butler_briefing(job, session, prompt, force=bool(job.prefix))
        job.prefix += chat_images.note(prompt, cwd)
        threading.Thread(target=_run_streaming,
                         args=(job, run_prompt, image_paths, cwd, model, effort, perm,
                               ponytail),
                         daemon=True).start()
        return job
    except BaseException:
        state.release_run(session["id"])
        raise
