"""Configuration (override via environment variables). See SECURITY notes in README."""

import os
import secrets

TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "")

# Root folder the project browser starts in. Typically the parent of your
# orgs/repos, e.g. ~/code  (with ~/code/<org>/<repo> underneath).
BASE_PATH = os.path.realpath(os.path.expanduser(
    os.environ.get("BASE_PATH", os.getcwd())))

# Optional project selected by default until one is chosen via /projects.
DEFAULT_PROJECT = os.environ.get("DEFAULT_PROJECT", "") or None

ALLOWED_CHAT_IDS = {
    int(x) for x in os.environ.get("ALLOWED_CHAT_IDS", "").replace(" ", "").split(",") if x
}

# Permission posture for the bot's plain-text path (`claude -p`). See SECURITY notes.
#   --permission-mode acceptEdits     (default) edits files, limited
#   --dangerously-skip-permissions    full autonomy incl. running commands
EXTRA_CLAUDE_ARGS = os.environ.get("EXTRA_CLAUDE_ARGS", "--permission-mode acceptEdits")

# Default permission ("operating") mode for the interactive chat clients when a
# run doesn't request one. Clients pick per-chat from MINIAPP_PERMISSION_MODES.
# "bypassPermissions" runs fully autonomously (never asks); "default" makes Claude
# ask before permissioned tools, surfacing Allow/Deny cards (stream-json control
# protocol); "auto" lets Claude's classifier decide; "plan" plans without editing.
MINIAPP_PERMISSION_MODE = os.environ.get("MINIAPP_PERMISSION_MODE", "auto")

# Model/effort the Mini App chat may request per message (passed as `claude
# --model`/`--effort`). The live model list now comes from the Anthropic Models
# API (see bridge/models.py) and is served to both frontends via the state
# endpoints; MINIAPP_MODELS is only the fallback used when that API/token is
# unavailable. Efforts stay hardcoded frontend-side; an unknown one drops.
MINIAPP_MODELS = ("opus", "sonnet", "haiku", "fable")
MINIAPP_EFFORTS = {"low", "medium", "high", "xhigh", "max"}
# Permission/operating modes the chat clients may request per message (passed as
# `claude --permission-mode`); the server rejects anything outside this set.
# These are exactly the CLI's own choices, canonical spelling: it also accepts
# "manual", but that is only an alias for "default" (normalizePermissionModeAlias),
# so storing it would give one posture two names on the session row.
MINIAPP_PERMISSION_MODES = {"auto", "plan", "acceptEdits", "bypassPermissions",
                            "dontAsk", "default"}

# The mode a dashboard or Mini App session is created with when no profile is
# bound to it; a session with a profile follows the profile's mode, else
# MINIAPP_PERMISSION_MODE. Either way a composer sends its device's last MODE pick
# with a new session's first prompt, and that pick is saved on the session. The
# saved mode runs on every surface, the bot chat too, in place of the permission
# flag in EXTRA_CLAUDE_ARGS (its other flags still apply).
# See docs/superpowers/specs/session-run-settings-design.md.
NEW_SESSION_PERMISSION_MODE = os.environ.get("NEW_SESSION_PERMISSION_MODE", "bypassPermissions")

# Appended to Claude's system prompt so it asks instead of guessing, and so what
# only the human can do comes first in a reply. Set empty to disable.
ASK_SYSTEM_PROMPT = os.environ.get("ASK_SYSTEM_PROMPT", (
    "You are operating through a Telegram bridge with a human who is usually on "
    "a phone, away from the keyboard. When your reply leaves them something only "
    "they can do (turn a setting on, log in, add a file), open it with a "
    "`> [!IMPORTANT]` box: the marker alone on its line, then one `> - ` line per "
    "to-do. No box when there are none, and a choice you need from them is an "
    "AskUserQuestion card, never a box line. Then lead with what is true now "
    "rather than what you did: the outcome first, then the evidence for it — the "
    "command you ran and its result, or the file:line to look at. "
    "Never report something as passing, working or fixed unless you "
    "ran it; say it is unverified instead. If a task is ambiguous, or you need a "
    "decision, a credential, or confirmation before doing something "
    "irreversible, STOP and ask rather than guessing, and ask with "
    "AskUserQuestion so the choice arrives as a card to tap instead of prose to "
    "type a reply to. Options you offer go in that card, not as a lettered list "
    "in prose, and an option with screenshots carries them in its preview as "
    "markdown images, one per state: ![In the box](/absolute/path.png). "
    "One decision, not an interrogation. Anything the human "
    "must read, a drafted message, a report, a result, goes in your final reply "
    "after the last tool call: text written before a tool call, an "
    "AskUserQuestion card included, reaches them only as a one-line summary. "
    "Ask first, deliver last."))

RUN_TIMEOUT = int(os.environ.get("RUN_TIMEOUT", "1800"))      # silence before a run is killed as hung (s)

# --- Run API (bridge/run_api.py) ----------------------------------------------
# Other programs on this machine hand the bridge a prompt (`mystical prompt`,
# POST /local/runs). How many of those runs may be live at once; the rest queue.
RUN_API_CONCURRENCY = int(os.environ.get("RUN_API_CONCURRENCY", "2"))
# Folders such runs may start in, comma-separated, each under BASE_PATH (what is
# below one counts). Empty = any git repository under BASE_PATH.
RUN_API_DIRS = os.environ.get("RUN_API_DIRS", "")
# The model aliases low to high. MINIAPP_MODELS above is in picker order, not by
# size, and the Models API lists newest first, so "the lowest" is spelled out here.
MODELS_LOW_TO_HIGH = ("haiku", "sonnet", "opus", "fable")
# The model a run gets when its caller names none: the lowest by default, since
# a program's prompt is more often a lookup than a build. Empty = the bridge's
# normal default (the project's default profile, else the CLI's own).
RUN_API_MODEL = os.environ.get("RUN_API_MODEL", MODELS_LOW_TO_HIGH[0]).strip()

# Denominator for the context meter: how big the window a session is filling is.
# The Models API doesn't report per-model windows, so one overridable number is
# the whole mechanism. 1M is the window of every model a session actually runs
# on (Opus 5, Fable 5, Sonnet 5); the old 200k default was a Haiku-era figure
# that read >100% on any real session — this machine's DB has turns at 504k.
CONTEXT_WINDOW = int(os.environ.get("CONTEXT_WINDOW", "1000000"))

# MCP servers a *new* session starts with, comma-separated, by their
# `claude mcp list` name (e.g. "playwright,chrome-devtools"). The rest start
# denied by name, so their tool schemas stay out of the context window: all
# servers on costs ~263k tokens of schemas against a 200k window, which kills a
# session with "Prompt is too long" before it reads anything.
#
# Only a seed. The Tools modal owns this — switching a server on there wins, and
# SAVE AS DEFAULT stores a new default (bridge/store.py) that this no longer
# overrides. Empty = every server denied by default.
MCP_SERVERS = os.environ.get("MCP_SERVERS", "")

# The browser a session's Playwright / chrome-devtools MCP server drives. Hidden
# (headless) by default: a headed Chrome lands on top of whatever the user is
# doing on this machine. Empty executable = the MCP's own default (stable
# Chrome); empty profile = the MCP's own persistent profile folder. Only bridge
# sessions see these — they ride in as flags on the re-declared server
# definitions (runner._with_browser), never into ~/.claude.json.
AI_BROWSER_HEADLESS = os.environ.get("AI_BROWSER_HEADLESS", "1").lower() not in ("0", "false", "no", "")
AI_BROWSER_EXECUTABLE = os.path.expanduser(os.environ.get("AI_BROWSER_EXECUTABLE", ""))
AI_BROWSER_PROFILE = os.path.expanduser(os.environ.get("AI_BROWSER_PROFILE", ""))
# The design view's browser (bridge/design_browser.py): stream (Chromium here, drawn as frames,
# every surface) or native (a web view inside the desktop app). The default; a view can switch.
DESIGN_BROWSER = os.environ.get("DESIGN_BROWSER", "stream").strip().lower()

# Session runs get Claude Code's --chrome: the Claude in Chrome extension, reached
# through Anthropic's relay as the account the run is on. Off until asked for.
CHROME_ACCESS = os.environ.get("CHROME_ACCESS", "0").lower() not in ("0", "false", "no", "")

# Auto-resume: only the user may stop a turn. A restart leaves the in-flight turn
# 'running' and the next boot resumes it (bridge/recovery.py); a Claude crash — or a
# hang kill (RUN_TIMEOUT of silence) — while the bridge stays up is resumed immediately
# (runner._maybe_auto_resume, capped per session so a session that keeps dying or
# keeps timing out can't burn tokens forever).
AUTO_RESUME = os.environ.get("AUTO_RESUME", "1").lower() not in ("0", "false", "no", "")

# Fallback ladder: what a usage-limit death does beyond waiting for the reset.
#   ask  — offer the available rungs (another Claude account) and let the
#          user pick; the session stays parked behind the card
#   auto — take the best rung immediately and report which one
#   wait — park only, the behaviour before the ladder existed
# Per-session overrides live in sessions.fallback_policy; see bridge/ladder.py.
FALLBACK_POLICY = os.environ.get("FALLBACK_POLICY", "ask").strip().lower()

# Push a Telegram message when a streaming (Mini App / dashboard) run needs your
# input or finishes, so you can walk away from the panel and still get pinged.
# The bot's own plain-text turns aren't notified (they already reply in-chat).
NOTIFY_ENABLE = os.environ.get("NOTIFY_ENABLE", "1").lower() not in ("0", "false", "no", "")
PREVIEW_PORT = int(os.environ.get("PREVIEW_PORT", "3000"))    # default dev port
START_CMD = os.environ.get("START_CMD", "npm run dev")        # default /server cmd
CLOUDFLARED_BIN = os.environ.get("CLOUDFLARED_BIN", "cloudflared")
# How the tunnel client reaches Cloudflare. http2 runs over TCP (port 7844), which gets
# through networks that drop UDP; the client's own default (quic, then http2) timed out on QUIC
# there and published a panel address that never worked (2026-12-10). "auto" or
# "quic" for the client's choice.
CLOUDFLARED_PROTOCOL = os.environ.get("CLOUDFLARED_PROTOCOL", "http2").strip()
# Which tunnel carries the Mini App: cloudflare (the default), or tailscale for a
# network that blocks Cloudflare's tunnel port 7844 (bridge/funnel.py,
# docs/adr/0001-mini-app-tunnel-over-443.md).
MINIAPP_TUNNEL = os.environ.get("MINIAPP_TUNNEL", "cloudflare").strip().lower() or "cloudflare"
TAILSCALE_BIN = os.environ.get("TAILSCALE_BIN", "tailscale")
TAILSCALED_BIN = os.environ.get("TAILSCALED_BIN", "tailscaled")
# The first part of the Funnel address: https://<this>.<tailnet>.ts.net
TAILSCALE_HOSTNAME = os.environ.get("TAILSCALE_HOSTNAME", "mystical").strip() or "mystical"
# The `claude` launcher. Left as a bare name so it resolves on PATH; the runner
# additionally falls back to known install dirs so a stripped PATH (systemd,
# cron, a non-login shell) can't make it vanish. Set to an absolute path to pin.
CLAUDE_BIN = os.environ.get("CLAUDE_BIN", "claude")

# --- Named tunnel ------------------------------------------------------------
# The Mini App panel runs behind a *named* tunnel so its URL is stable
# (https://PREVIEW_HOSTNAME — the name is historical, it fronts the panel)
# instead of a random throwaway hostname that would break every panel link
# already sent to Telegram on each restart. The tunnel + DNS are provisioned once
# with the provider's API; the credentials file (git-ignored, in $HOME) lets the
# client run it locally. Unset -> the panel falls back to a quick tunnel.
PREVIEW_HOSTNAME = os.environ.get("PREVIEW_HOSTNAME", "")
TUNNEL_NAME = os.environ.get("TUNNEL_NAME", "")
TUNNEL_ID = os.environ.get("TUNNEL_ID", "")
TUNNEL_CREDENTIALS_FILE = os.path.expanduser(os.environ.get("TUNNEL_CREDENTIALS_FILE", ""))
TUNNEL_CONFIG_FILE = os.path.expanduser(os.environ.get("TUNNEL_CONFIG_FILE", ""))

POLL_TIMEOUT = 30
API = f"https://api.telegram.org/bot{TOKEN}"
TG_MAX = 4000
# Answers go as Telegram's rich messages (Bot API 10.1, June 2026): Telegram renders
# the Markdown itself (tables, headings, task lists, folds), up to TG_RICH_MAX
# characters in one message. Off, or for an app that shows them as unsupported:
# the small HTML subset telegram._md_to_html makes, split into TG_MAX chunks.
TG_RICH = os.environ.get("TG_RICH", "1").lower() not in ("0", "false", "no", "")
TG_RICH_MAX = 32768
MAX_BTNS = 40                     # folder buttons per browser screen
SKIP_DIRS = {"node_modules", "__pycache__", ".git", ".venv", "venv",
             "dist", "build", ".next", "target", ".cache"}

# --- Mini App ----------------------------------------------------------------
MINIAPP_ENABLE = os.environ.get("MINIAPP_ENABLE", "1").lower() not in ("0", "false", "no", "")
MINIAPP_PORT = int(os.environ.get("MINIAPP_PORT", "8787"))   # local HTTP bind port

# The settings below all buy a model call nobody asked for, so they default OFF
# and are switched on per install from the dashboard's AI tab
# (bridge/aifeatures.py owns that precedence — a persisted switch beats the
# setting here).
# Auto-title new sessions with an LLM-generated subject after the first turn
# (Claude-app style), replacing the first-prompt placeholder.
TITLE_ENABLE = os.environ.get("TITLE_ENABLE", "0").lower() \
    not in ("0", "false", "no", "")
# Context-aware "start a new session?" guardrail: before a substantial prompt
# resumes a session that already has history, a cheap one-shot decides whether it
# belongs there. Unrelated → the prompt is held and the user picks.
RELEVANCE_CHECK = os.environ.get("RELEVANCE_CHECK", "0").lower() \
    not in ("0", "false", "no", "")
RELEVANCE_MODEL = os.environ.get("RELEVANCE_MODEL", "haiku")
RELEVANCE_MIN_CHARS = int(os.environ.get("RELEVANCE_MIN_CHARS", "280"))
RELEVANCE_CONTEXT_TURNS = int(os.environ.get("RELEVANCE_CONTEXT_TURNS", "3"))
# Measured 8-15s per check (haiku, incl. CLI cold start) — not the ~2-4s the design
# doc guessed. At a tighter timeout every check fails open and the guardrail is a
# silent no-op, so this is deliberately generous; it only runs on long prompts.
RELEVANCE_TIMEOUT = int(os.environ.get("RELEVANCE_TIMEOUT", "25"))
# Skill router (bridge/route.py): rules, not a model call, that put Matt Pocock's
# /command in front of a prompt. It runs on its own, so the master switch ships
# OFF; the sub-switches ship ON but obey it, so they do nothing until it is
# on. GRILL_CARDS adds a line to every run's system prompt, so it ships OFF too.
ROUTER_ENABLE = os.environ.get("ROUTER_ENABLE", "0").lower() \
    not in ("0", "false", "no", "")
ROUTER_AUTO = os.environ.get("ROUTER_AUTO", "1").lower() \
    not in ("0", "false", "no", "")
ROUTER_NEXT = os.environ.get("ROUTER_NEXT", "1").lower() \
    not in ("0", "false", "no", "")
ROUTER_ZONE = os.environ.get("ROUTER_ZONE", "1").lower() \
    not in ("0", "false", "no", "")
# TICKETS (bridge/tickets.py) starts sessions by itself, so it ships OFF as well.
TICKET_RUNS = os.environ.get("TICKET_RUNS", "0").lower() \
    not in ("0", "false", "no", "")
# APPROVE BEFORE BUILD: tickets wait for a tap before any session starts. Off = trust the skill.
TICKET_APPROVE = os.environ.get("TICKET_APPROVE", "0").lower() \
    not in ("0", "false", "no", "")
# REVIEW AFTER MERGE: the council reads a merged ticket set before RETRO. Ships on, and obeys TICKETS.
MERGE_REVIEW = os.environ.get("MERGE_REVIEW", "1").lower() \
    not in ("0", "false", "no", "")
GRILL_CARDS = os.environ.get("GRILL_CARDS", "0").lower() \
    not in ("0", "false", "no", "")
# DESIGN PACK (bridge/paths.py, design_pack): off until it wins the blind test.
DESIGN_PACK_ENABLE = os.environ.get("DESIGN_PACK_ENABLE", "0").lower() \
    not in ("0", "false", "no", "")
# --- Next-up board -----------------------------------------------------------
# Ranked next steps across the repos with recent session activity. One read-only
# scout per changed repo. See the next-up-board design.
NEXTUP_ENABLE = os.environ.get("NEXTUP_ENABLE", "0").lower() \
    not in ("0", "false", "no", "")
NEXTUP_DAYS = int(os.environ.get("NEXTUP_DAYS", "7"))        # activity window
NEXTUP_MAX_REPOS = int(os.environ.get("NEXTUP_MAX_REPOS", "6"))  # hard cost ceiling
NEXTUP_SCOUT_TIMEOUT = int(os.environ.get("NEXTUP_SCOUT_TIMEOUT", "120"))
NEXTUP_MODEL = os.environ.get("NEXTUP_MODEL", "haiku")       # what a scout turn runs on

# --- Lessons -----------------------------------------------------------------
# Write a short lesson about what each finished turn built, into that repo's
# .mystical/learn/. Read (and opted out of, per repo) in the dashboard's LEARN
# tab. Automatic — nobody clicks it — so it defaults OFF.
LEARN_ENABLE = os.environ.get("LEARN_ENABLE", "0").lower() \
    not in ("0", "false", "no", "")

# Nightly pass over each repo's new lessons and failed turns, distilled into a
# ten-line digest at .mystical/docs/dream.md that every later session in that
# repo carries in its prompt pack. Runs on its own — nobody clicks it — so it
# defaults OFF.
DREAM_ENABLE = os.environ.get("DREAM_ENABLE", "0").lower() \
    not in ("0", "false", "no", "")

# --- Run command detection ----------------------------------------------------
# Opening a project's TERMINAL tab, or analysing it, works out how to start its
# dev server. A free heuristic reads the lockfile and scripts first; this decides
# whether a repo the heuristic can't read may fall through to a model call. That
# fall-through is automatic — nobody clicks it — so it defaults OFF.
DESIGN_CRITIC_ENABLE = os.environ.get("DESIGN_CRITIC_ENABLE", "1").lower() not in ("0", "false", "off", "no")
EXPLAIN_ENABLE = os.environ.get("EXPLAIN_ENABLE", "1").lower() not in ("0", "false", "off", "no")
# A model call for each command a permission card asks about, made on its own as the card
# appears (bridge/cmdexplain.py) — nobody clicks it — so it defaults OFF.
EXPLAIN_COMMANDS_ENABLE = os.environ.get("EXPLAIN_COMMANDS_ENABLE", "0").lower() \
    not in ("0", "false", "off", "no", "")
REFINE_ENABLE = os.environ.get("REFINE_ENABLE", "1").lower() not in ("0", "false", "off", "no")
TRANSLATE_ENABLE = os.environ.get("TRANSLATE_ENABLE", "1").lower() not in ("0", "false", "off", "no")
PREVIEW_DETECT_AI = os.environ.get("PREVIEW_DETECT_AI", "0").lower() \
    not in ("0", "false", "no", "")

# --- Ponytail (code-minimalism level for every run) --------------------------
# Off, the plugin is told `off` for every run (absent would mean its own default,
# full) and its prompt-box cluster and level pickers leave the dashboard.
PONYTAIL_ENABLE = os.environ.get("PONYTAIL_ENABLE", "1").lower() \
    not in ("0", "false", "no", "")

# --- Project map (graphify) ---------------------------------------------------
# The per-project code graph: built after a turn, ~400 tokens of structure in
# every session's system prompt. Off, nothing is built or injected and the MAP
# chip and tab leave the dashboard.
GRAPH_ENABLE = os.environ.get("GRAPH_ENABLE", "1").lower() \
    not in ("0", "false", "no", "")

# --- Rivendell tasks -----------------------------------------------------------
# A session in a repo on a Rivendell task board is told to find the task behind
# its work, or ask and then file one, and gets the two goals
# tools that do it (bridge/rivendell.py work_list / work_create). Off, no note
# goes out and the tools are hidden. Rivendell's own runs never get either.
RIVENDELL_TRACK = os.environ.get("RIVENDELL_TRACK", "1").lower() \
    not in ("0", "false", "no", "")

# --- Generated commit messages -----------------------------------------------
# The GIT tab's "generate" button and the header's SHIP button describe a diff
# with a one-shot haiku call. Unlike the extras above this only runs when you
# press something, so it defaults ON; the switch is here to make the spend
# visible and stoppable.
COMMIT_MSG_AI = os.environ.get("COMMIT_MSG_AI", "1").lower() \
    not in ("0", "false", "no", "")
# AUTO SETUP: the New automation tab's "Set it up" asks haiku once, on a press, for a
# sentence bridge/autoparse.py's rules found no time in.
AUTO_SETUP_AI = os.environ.get("AUTO_SETUP_AI", "1").lower() \
    not in ("0", "false", "no", "")
# STYLE WITH AI (SETTINGS ▸ Projects): one sonnet call, with a picture, per press.
LOGO_STYLE_AI = os.environ.get("LOGO_STYLE_AI", "1").lower() \
    not in ("0", "false", "no", "")
# The bell's UPDATE NOTES: a haiku summary of what a pull changed, at boot.
CHANGELOG_ENABLE = os.environ.get("CHANGELOG_ENABLE", "1").lower() \
    not in ("0", "false", "no", "")

# --- Rivendell PR review plugin ----------------------------------------------
# A websocket client that connects to a rivendell-api instance, listens for
# pr-review-request events, runs each review as an autonomous Claude session,
# and POSTs the result back. An automatic outbound integration that executes
# work on its own, so it defaults OFF (NEXTUP/LEARN precedent) and needs an
# explicit API URL + bearer token (minted in Rivendell: Profile -> Tokens, with
# the LLM capability) to do anything.
RIVENDELL_ENABLE = os.environ.get("RIVENDELL_ENABLE", "0").lower() \
    not in ("0", "false", "no", "")
RIVENDELL_API_URL = os.environ.get("RIVENDELL_API_URL", "").rstrip("/")
# Optional explicit websocket address. Empty -> derived from the API URL at
# CONNECT time (http->ws, path /agent; see rivendell._ws_url) so a URL changed
# live from the dashboard's PLUGINS settings is honoured on the next reconnect.
RIVENDELL_WS_URL = os.environ.get("RIVENDELL_WS_URL", "")
RIVENDELL_TOKEN = os.environ.get("RIVENDELL_TOKEN", "")
# Model the review sessions run with (passed straight to `claude --model`).
RIVENDELL_MODEL = os.environ.get("RIVENDELL_MODEL", "opus")
# Where review sessions run. Empty -> BASE_PATH. A checkout under BASE_PATH
# keeps the dashboard's project label clean.
RIVENDELL_WORKDIR = os.path.realpath(os.path.expanduser(
    os.environ.get("RIVENDELL_WORKDIR", ""))) if os.environ.get("RIVENDELL_WORKDIR") \
    else ""
# Wall-clock cap for one review before it is interrupted and reported failed.
RIVENDELL_REVIEW_TIMEOUT = int(os.environ.get("RIVENDELL_REVIEW_TIMEOUT", "3600"))
# Wall-clock cap for one task implementation. Implementations write code, run
# tests and push — routinely 2-3x a review's wall clock, hence the 3h default.
RIVENDELL_IMPL_TIMEOUT = int(os.environ.get("RIVENDELL_IMPL_TIMEOUT", "10800"))

UPLOAD_MAX_MB = int(os.environ.get("UPLOAD_MAX_MB", "10"))   # per screenshot
UPLOAD_MAX_COUNT = int(os.environ.get("UPLOAD_MAX_COUNT", "8"))
UPLOAD_DIR = os.path.join(BASE_PATH, ".bridge_uploads")
# A finished run's screenshots stay on disk so the transcript can still show them
# (dashboard GET /local/attachment); each run's end prunes dirs older than this.
UPLOAD_KEEP_DAYS = int(os.environ.get("UPLOAD_KEEP_DAYS", "7"))

# The video kind's tools (rivendell_video.py): ffmpeg for audio and frames,
# whisper.cpp for the transcript. Installed per bridge Mac (brew install ffmpeg whisper-cpp).
FFMPEG_BIN = os.environ.get("FFMPEG_BIN", "ffmpeg")
WHISPER_BIN = os.environ.get("WHISPER_BIN", "whisper-cli")
WHISPER_MODEL = os.path.expanduser(
    os.environ.get("WHISPER_MODEL", "~/.cache/whisper-cpp/ggml-large-v3-turbo.bin"))

# --- Session store -----------------------------------------------------------
# SQLite source of truth for conversations (sessions/turns/events). Lives in
# $HOME (outside the repo), git-ignored, mode 600.
BRIDGE_DB = os.path.expanduser(os.environ.get("BRIDGE_DB", "~/.bridge_state/bridge.db"))

# Voice input (bridge/dictation.py): ElevenLabs' address. Its data-residency plans have their own
# (https://api.eu.residency.elevenlabs.io). The key is not here: it's added in Settings ▸ Voice.
ELEVENLABS_API = os.environ.get("ELEVENLABS_API") or "https://api.elevenlabs.io"

# --- Desktop dashboard (localhost-only, NEVER tunneled) ----------------------
# A second HTTP server bound to 127.0.0.1 that is a full-parity Claude client +
# live log viewer. Because any web page can POST to 127.0.0.1, requests are gated
# on a Host allow-list (anti DNS-rebinding) and state-changing requests require
# DASH_TOKEN (anti CSRF). The dashboard acts as DASH_CHAT_ID's sessions.
DASH_ENABLE = os.environ.get("DASH_ENABLE", "1").lower() not in ("0", "false", "no", "")
DASH_HOST = "127.0.0.1"
DASH_PORT = int(os.environ.get("DASH_PORT", "8790"))
# Unset → a fresh random token per run (secure default). Set DASH_TOKEN="" to
# DISABLE the gate so the dashboard opens with no ?token= (localhost-only
# convenience; drops the CSRF defense — see the SECURITY note above).
_dash_token = os.environ.get("DASH_TOKEN")
DASH_TOKEN = secrets.token_urlsafe(24) if _dash_token is None else _dash_token
# Unset → the lowest allow-listed PRIVATE chat. A group (negative id) is never
# the owner: every member could then answer for you (NEEDS YOU, dispatch._owner).
DASH_CHAT_ID = int(os.environ.get("DASH_CHAT_ID", "0")) or min(
    (c for c in ALLOWED_CHAT_IDS if c > 0), default=0)

# --- Landing page (localhost-only) -------------------------------------------
# site/dist on its own port, so the marketing page can be looked at locally.
LANDING_PORT = int(os.environ.get("LANDING_PORT", "8791"))


def is_owner(chat_id) -> bool:
    """May turns be auto-resumed on this chat id's behalf?

    ALLOWED_CHAT_IDS is the Telegram trust boundary, but the dashboard's sessions
    are owned by DASH_CHAT_ID — which is 0 on a Telegram-free install and so fails
    that set check. Resume paths must use this instead of the raw set, or a
    dashboard-only install silently never resumes anything (see limits._fire,
    which pops entries before checking, i.e. drops rather than defers them).
    """
    return chat_id in ALLOWED_CHAT_IDS or (
        DASH_ENABLE and chat_id is not None and chat_id == DASH_CHAT_ID)
