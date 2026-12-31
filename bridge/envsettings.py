"""Every environment setting that had no switch, as one editable list.

`bridge/aifeatures.py` lifted the model-spending extras out of the environment
and into a tab, because a switch only whoever deployed the bridge can reach is
not a setting anybody has. The rest of `bridge/config.py` was left where it was:
a run's timeout, the permission mode new sessions carry, the dev-server command,
the ports. Same problem, so this is the same answer applied to the remainder —
one table of what is settable, persisted next to the DB, edited from the
dashboard's SYSTEM tab.

Precedence matches aifeatures': the persisted value wins; with none, the
environment (what `config` read at import) decides; with neither, the code
default. The mechanism is deliberately blunt — `apply()` writes straight onto the
`config` module's attributes, and since every consumer in the bridge reads
`config.X` at call time rather than copying it at import, a saved value is live
for the next turn without a restart and without touching those call sites.

Not everything can be live: a port is bound once, the DB is opened once, the
Telegram token is what the poll loop is already authenticated with. Those carry
``live: False`` and say so in the UI — they still persist, they just take effect
on the next start. Nothing here rewrites your .env; that file stays the boot
default this layer sits on top of, so clearing an override always has somewhere
to fall back to.

Stdlib only, one small JSON file, readable by a bridge whose store is
mid-migration.
"""

import json
import os
import threading

from bridge import config, integrations

# key    -- the environment variable name; also the id the API and UI use
# attr   -- the bridge.config attribute it sets, when the two differ
# type   -- bool | int | str | text | path | enum | csvint | secret
# live   -- does saving it change behaviour now, or only on the next start?
# group  -- the block it renders under
# hint   -- the one line under its label
# about  -- the paragraph behind the ⓘ
SETTINGS = (
    # --- access -------------------------------------------------------------
    {"key": "TELEGRAM_BOT_TOKEN", "attr": "TOKEN", "type": "secret", "live": False,
     "group": "ACCESS", "label": "BOT TOKEN", "hint": "the @BotFather token this bot runs as",
     "about": "The bridge authenticates its long-poll loop with this at boot, so a "
              "new one only takes effect on the next start. Shown masked and never "
              "returned in full."},
    {"key": "ALLOWED_CHAT_IDS", "type": "csvint", "live": False,
     "group": "ACCESS", "label": "ALLOWED CHAT IDS", "hint": "comma-separated; who may drive this bridge",
     "placeholder": "123456789, 987654321",
     "about": "The Telegram trust boundary: anyone here can run Claude and start dev "
              "servers on this machine. Empty means discovery mode — the bridge "
              "answers but executes nothing. Changing it mid-run would leave the Mini "
              "App menu button pointed at the old set, so it waits for a restart."},
    {"key": "DASH_TOKEN", "type": "secret", "live": False, "allow_empty": True,
     "group": "ACCESS", "label": "DASHBOARD TOKEN", "hint": "anti-CSRF gate on the ?token= link",
     "about": "Any web page can POST to 127.0.0.1, so state-changing dashboard "
              "requests carry this. Saving an empty value DISABLES the gate "
              "(localhost convenience, drops the CSRF defence). Clearing the override "
              "returns to whatever the environment set — with nothing set there, a "
              "fresh random token each start."},
    {"key": "DASH_CHAT_ID", "type": "int", "live": False, "min": 0,
     "group": "ACCESS", "label": "DASHBOARD CHAT ID", "hint": "whose sessions the dashboard acts as",
     "about": "The dashboard has no Telegram identity of its own; its sessions belong "
              "to this chat id. 0 means the lowest allowed chat id, or a "
              "Telegram-free install."},

    # --- projects -----------------------------------------------------------
    {"key": "BASE_PATH", "type": "path", "live": False,
     "group": "PROJECTS", "label": "BASE PATH", "hint": "the folder the project browser starts in",
     "about": "Typically the parent of your repos. The upload directory hangs off it, "
              "and the browser refuses to walk above it, so moving it is a restart: "
              "sessions recorded under the old root would stop resolving."},
    {"key": "DEFAULT_PROJECT", "type": "str", "live": True,
     "group": "PROJECTS", "label": "DEFAULT PROJECT", "hint": "selected until a chat picks one",
     "about": "A path under BASE_PATH that a chat with no project of its own starts "
              "in. Empty means the bridge asks first."},

    # --- runs ---------------------------------------------------------------
    {"key": "RUN_TIMEOUT", "type": "int", "live": True, "min": 60, "max": 86400, "unit": "seconds",
     "group": "RUNS", "label": "RUN TIMEOUT", "hint": "silence before the watchdog kills a run as hung",
     "about": "Counts seconds without any output from the run — a busy turn can run "
              "for hours; only a run that has gone quiet, and is not waiting on an "
              "Allow/Deny card or an unanswered question, is killed. A run stopped "
              "here is not a user Stop, so AUTO-RESUME will restart it where it left off."},
    {"key": "AUTO_RESUME", "type": "bool", "live": True,
     "group": "RUNS", "label": "AUTO-RESUME", "hint": "restart a turn that died without you stopping it",
     "about": "Only you may stop a turn. A bridge restart leaves the in-flight turn "
              "'running' and the next boot resumes it; a Claude crash, a 5xx, or a "
              "RUN TIMEOUT kill while the bridge stays up is resumed immediately. "
              "Capped at five consecutive dead turns per session, so one that keeps "
              "dying can't burn tokens forever. Off, every such turn stays stopped "
              "and waits for you."},
    {"key": "CONTEXT_WINDOW", "type": "int", "live": True, "min": 1000, "unit": "tokens",
     "group": "RUNS", "label": "CONTEXT WINDOW", "hint": "denominator for the context meter",
     "about": "The Models API doesn't report per-model windows, so the meter needs one "
              "number. 1M covers every model a session runs on; lower it only for a "
              "200k model like Haiku. A session pinned to an auto-compact token count "
              "counts up to that instead. Display only — it doesn't change what any "
              "model actually accepts."},
    {"key": "RUN_API_CONCURRENCY", "type": "int", "live": True, "min": 1, "max": 16,
     "group": "RUNS", "label": "RUN API SLOTS", "hint": "runs other programs may have live at once",
     "about": "Programs on this machine start sessions with `mystical prompt` (the "
              "run API). This many run at the same time and the rest wait their "
              "turn, oldest first. A run waiting on your answer or parked on a "
              "usage limit keeps its slot."},
    {"key": "RUN_API_DIRS", "type": "str", "live": True,
     "group": "RUNS", "label": "RUN API FOLDERS", "hint": "where the run API may start a session",
     "placeholder": "~/projects/atlas, ~/projects/reports",
     "about": "Comma-separated folders under BASE PATH; a run may start in one or "
              "anywhere below it. Empty allows any git repository under BASE PATH. "
              "Such a session gets the mode a dashboard session would: the "
              "project's default profile, else NEW SESSION MODE."},
    {"key": "RUN_API_MODEL", "type": "str", "live": True,
     "group": "RUNS", "label": "RUN API MODEL", "hint": "model for a run whose caller names none",
     "placeholder": "haiku",
     "about": "`mystical prompt --model sonnet` (or \"model\" in the request) picks "
              "a run's model. Without one the run gets this: haiku, the lowest, "
              "unless you change it. An alias (haiku, sonnet, opus, fable) or a "
              "full model id. Empty means the bridge's normal default: the "
              "project's default profile, else the CLI's own."},
    {"key": "NEW_SESSION_PERMISSION_MODE", "type": "enum", "live": True,
     "choices": ("plan", "default", "dontAsk", "acceptEdits", "auto", "bypassPermissions"),
     "group": "RUNS", "label": "NEW SESSION MODE", "hint": "mode a new session with no profile starts in",
     "about": "A session with a profile follows the profile's mode, else FALLBACK MODE. "
              "Either way, a composer sends its device's last MODE pick with a new "
              "session's first message, and that pick is saved on the session. "
              "Persisted on the session, so continuing it from any surface — the bot "
              "chat included — keeps the posture, until a pick in a composer changes "
              "the session's mode. 'bypassPermissions' is full autonomy: anything "
              "that can inject a prompt then runs commands as you. 'default' surfaces "
              "Allow/Deny cards; 'plan' plans without editing; 'dontAsk' never "
              "prompts and denies anything not pre-approved."},
    {"key": "MINIAPP_PERMISSION_MODE", "type": "enum", "live": True,
     "choices": ("plan", "default", "dontAsk", "acceptEdits", "auto", "bypassPermissions"),
     "group": "RUNS", "label": "FALLBACK MODE", "hint": "used when neither a run nor its session has a mode",
     "about": "A run takes the mode it was sent with, else its session's; this is what "
              "it gets when neither has one (a session the bot started, before any "
              "pick). 'auto' lets Claude's own classifier decide."},
    {"key": "EXTRA_CLAUDE_ARGS", "type": "str", "live": True,
     "group": "RUNS", "label": "BOT CLI ARGS", "hint": "flags for the plain-text Telegram path",
     "placeholder": "--permission-mode acceptEdits",
     "about": "Only the bot's `claude -p` path uses these. When the session it continues "
              "has a mode (one started or picked in the dashboard or Mini App), that "
              "mode replaces the permission flag here; the other flags still apply. "
              "'--dangerously-skip-permissions' is full autonomy — set it only with "
              "ALLOWED CHAT IDS locked down."},
    {"key": "CLAUDE_BIN", "type": "str", "live": True,
     "group": "RUNS", "label": "CLAUDE BINARY", "hint": "the launcher, bare name or absolute path",
     "about": "Left as a bare name it resolves on PATH, and the runner also falls back "
              "to the known install dirs so a stripped PATH (systemd, cron, a "
              "non-login shell) can't make it vanish. Set an absolute path to pin one "
              "install."},
    {"key": "FFMPEG_BIN", "type": "str", "live": True,
     "group": "RUNS", "label": "FFMPEG", "hint": "the ffmpeg a video job extracts audio and frames with",
     "placeholder": "ffmpeg",
     "about": "Rivendell's video kind (a client's recording in their drive) runs ffmpeg "
              "on this machine for the audio track and one frame per screen change. "
              "A bare name is looked up on PATH; a missing tool fails the job with "
              "'command not found' and the viewer offers another bridge."},
    {"key": "WHISPER_BIN", "type": "str", "live": True,
     "group": "RUNS", "label": "WHISPER", "hint": "whisper.cpp's whisper-cli, for the transcript",
     "placeholder": "whisper-cli",
     "about": "The speech-to-text of the video kind: brew install whisper-cpp. Runs on "
              "the Apple GPU; a 10-minute recording takes about half a minute."},
    {"key": "WHISPER_MODEL", "type": "str", "live": True,
     "group": "RUNS", "label": "WHISPER MODEL", "hint": "the ggml model file whisper-cli loads",
     "placeholder": "~/.cache/whisper-cpp/ggml-large-v3-turbo.bin",
     "about": "Download once per machine from huggingface.co/ggerganov/whisper.cpp "
              "(large-v3-turbo, 1.6 GB, good on Dutch and English). The transcript's "
              "language is set per file in Rivendell, never detected."},
    {"key": "ELEVENLABS_API", "type": "str", "live": True,
     "group": "RUNS", "label": "ELEVENLABS ADDRESS", "hint": "where voice input sends its key and its sound",
     "placeholder": "https://api.elevenlabs.io",
     "about": "Only for an ElevenLabs plan with data residency, which has an address of "
              "its own, like https://api.eu.residency.elevenlabs.io. The key and the "
              "limits are in Settings, Voice."},
    {"key": "MCP_SERVERS", "type": "str", "live": True,
     "group": "RUNS", "label": "MCP SEED", "hint": "servers a new session starts with, comma-separated",
     "placeholder": "playwright,chrome-devtools",
     "about": "By `claude mcp list` name. The rest start denied so their tool schemas "
              "stay out of the window — every server on this machine costs more "
              "schema than a 200k window holds, which kills a session before it reads "
              "anything. A seed only: the Tools modal's SAVE AS DEFAULT outranks it."},
    {"key": "ASK_SYSTEM_PROMPT", "type": "text", "live": True, "allow_empty": True,
     "group": "RUNS", "label": "SYSTEM PROMPT", "hint": "appended to every run's system prompt",
     "about": "What makes a run answer like something reporting to a phone: outcome "
              "first, never claim something passes without running it, and stop on a "
              "card rather than guess. Empty disables the append entirely."},
    {"key": "NOTIFY_ENABLE", "type": "bool", "live": True,
     "group": "RUNS", "label": "PUSH ON FINISH", "hint": "ping Telegram when a panel run needs you or ends",
     "about": "Lets you walk away from the dashboard or Mini App and still get told. "
              "The bot's own plain-text turns are never notified — they already reply "
              "in the chat."},
    {"key": "TG_RICH", "type": "bool", "live": True,
     "group": "RUNS", "label": "RICH ANSWERS", "hint": "the bot sends answers as rich messages",
     "about": "Telegram's rich messages (Bot API 10.1) show an answer's Markdown as it "
              "was written: tables, headings, task lists, long code folded. Off, answers "
              "go as the plain HTML they always did. One Telegram refuses goes that way anyway."},

    # --- browser ------------------------------------------------------------
    {"key": "AI_BROWSER_HEADLESS", "type": "bool", "live": True,
     "group": "BROWSER", "label": "HIDDEN", "hint": "the AI's browser runs headless — no window ever opens",
     "about": "The Playwright and chrome-devtools MCP servers launch a visible Chrome "
              "by default, on top of whatever you are doing. On, they run headless and "
              "the run is told so. Switch off only for something you must click "
              "through yourself, like a login."},
    {"key": "AI_BROWSER_EXECUTABLE", "type": "path", "live": True, "allow_empty": True,
     "group": "BROWSER", "label": "BROWSER BINARY", "hint": "which browser the AI drives; empty = Chrome",
     "placeholder": "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
     "about": "Any Chromium-based binary both MCPs can launch. Empty is their own "
              "default, stable Chrome. Arc does not work: its shell never starts the "
              "engine under automation flags while Arc is open (tested 2026-10-15)."},
    {"key": "AI_BROWSER_PROFILE", "type": "path", "live": True, "allow_empty": True,
     "group": "BROWSER", "label": "PROFILE FOLDER", "hint": "the profile the AI's browser keeps; empty = each MCP's own",
     "placeholder": "~/.bridge_state/ai-browser",
     "about": "The AI's own profile, never yours: Chromium refuses to open a profile a "
              "running browser holds, so pointing this at your Chrome or Arc data fails. "
              "Logins the AI makes persist here between sessions. One folder serves one "
              "browser at a time — two sessions browsing at once need it empty."},
    {"key": "DESIGN_BROWSER", "type": "enum", "live": True, "choices": ("stream", "native"),
     "group": "BROWSER", "label": "DESIGN VIEW BROWSER", "hint": "the browser a live page opens in, in the design view",
     "about": "stream: Chromium on this machine, shown as a live picture you click and type into. It works "
              "everywhere, the phone included, and agents send it real clicks and keys. native: a real web view "
              "inside the desktop app, laid over the design view; only in Mystical.app, Mystical.exe and the Linux "
              "window. Both keep each project's sign-ins and storage until you press Clear, but separately: "
              "switching shows the other one's. A chat's view and its agents can switch for one page that "
              "won't work; this is where every new view starts."},
    {"key": "CHROME_ACCESS", "type": "bool", "live": True,
     "group": "BROWSER", "label": "CLAUDE IN CHROME", "hint": "sessions use your Chrome through the Claude in Chrome extension",
     "about": "Session runs start with Claude Code's --chrome. The browser tools reach the "
              "extension through Anthropic's relay, signed in as the account the run is on, "
              "so they only connect when the extension is signed in to that same claude.ai "
              "account and organization; on any other account the tools report not connected "
              "and the run carries on without them. Needs the extension "
              "(claude.ai/chrome) in a running Chrome. Titles, commit messages and other "
              "one-shots never get it."},

    # --- dev server ---------------------------------------------------------
    {"key": "START_CMD", "type": "str", "live": True,
     "group": "DEV SERVER", "label": "START COMMAND", "hint": "default command for /server",
     "placeholder": "npm run dev",
     "about": "The fallback for a repo whose own command hasn't been detected or set. "
              "Per-project commands are stored with the project and win over this."},
    {"key": "PREVIEW_PORT", "type": "int", "live": True, "min": 1, "max": 65535,
     "group": "DEV SERVER", "label": "DEV PORT", "hint": "port the preview link assumes",
     "about": "Where the dev server is expected to listen when a project doesn't say "
              "otherwise."},
    {"key": "CLOUDFLARED_BIN", "type": "str", "live": True,
     "group": "DEV SERVER", "label": "TUNNEL BINARY", "hint": "the tunnel client executable",
     "about": "Bare name resolves on PATH. Set an absolute path if it lives somewhere "
              "a non-login shell won't find."},
    {"key": "CLOUDFLARED_PROTOCOL", "type": "enum", "live": True, "choices": ("http2", "quic", "auto"),
     "group": "DEV SERVER", "label": "TUNNEL PROTOCOL", "hint": "how the tunnel reaches Cloudflare",
     "about": "http2 runs over TCP (port 7844) and gets through networks that drop UDP; quic is "
              "the client's faster default where UDP works; auto lets the client choose. "
              "Takes effect when the tunnel next opens."},

    # --- uploads ------------------------------------------------------------
    {"key": "UPLOAD_MAX_MB", "type": "int", "live": True, "min": 1, "max": 512, "unit": "MB",
     "group": "UPLOADS", "label": "MAX SIZE", "hint": "per screenshot",
     "about": "A single attachment larger than this is refused before it is written."},
    {"key": "UPLOAD_MAX_COUNT", "type": "int", "live": True, "min": 1, "max": 100,
     "group": "UPLOADS", "label": "MAX PER MESSAGE", "hint": "attachments one prompt may carry",
     "about": "How many images a single prompt may bring."},
    {"key": "UPLOAD_KEEP_DAYS", "type": "int", "live": True, "min": 1, "max": 3650, "unit": "days",
     "group": "UPLOADS", "label": "KEEP FOR", "hint": "before a finished run's images are pruned",
     "about": "Screenshots outlive their run so the transcript can still show them. "
              "Each run's end prunes directories older than this."},

    # --- AI tuning ----------------------------------------------------------
    {"key": "RELEVANCE_MODEL", "type": "str", "live": True,
     "group": "AI TUNING", "label": "GUARD MODEL", "hint": "model for the new-session guard",
     "about": "Only consulted while the AI tab's NEW-SESSION GUARD is on."},
    {"key": "RELEVANCE_MIN_CHARS", "type": "int", "live": True, "min": 1, "unit": "chars",
     "group": "AI TUNING", "label": "GUARD MIN LENGTH", "hint": "shorter prompts are never checked",
     "about": "Short follow-ups never pay for a check. Raise it to check less."},
    {"key": "RELEVANCE_CONTEXT_TURNS", "type": "int", "live": True, "min": 1, "max": 50,
     "group": "AI TUNING", "label": "GUARD CONTEXT", "hint": "turns of history the check reads",
     "about": "How much of the session the guard sees before judging whether a prompt "
              "continues it."},
    {"key": "RELEVANCE_TIMEOUT", "type": "int", "live": True, "min": 1, "unit": "seconds",
     "group": "AI TUNING", "label": "GUARD TIMEOUT", "hint": "before the check fails open",
     "about": "Measured 8-15s per check including CLI cold start, so this is "
              "deliberately generous — at a tighter timeout every check fails open and "
              "the guard is a silent no-op. A failure always lets the prompt through."},
    {"key": "NEXTUP_MODEL", "type": "str", "live": True,
     "group": "AI TUNING", "label": "SCOUT MODEL", "hint": "model for the next-up board's scout turn",
     "about": "What every next-up scout turn runs on, while the AI tab's "
              "NEXT-UP BOARD is on."},
    {"key": "NEXTUP_DAYS", "type": "int", "live": True, "min": 1, "max": 365, "unit": "days",
     "group": "AI TUNING", "label": "SCOUT WINDOW", "hint": "how far back activity counts",
     "about": "Repos with no session activity inside this window aren't scouted."},
    {"key": "NEXTUP_MAX_REPOS", "type": "int", "live": True, "min": 1, "max": 50,
     "group": "AI TUNING", "label": "SCOUT CEILING", "hint": "repos scouted per refresh",
     "about": "The hard cost ceiling on one board refresh. Only a repo whose git state "
              "moved is re-scouted at all."},
    {"key": "NEXTUP_SCOUT_TIMEOUT", "type": "int", "live": True, "min": 1, "unit": "seconds",
     "group": "AI TUNING", "label": "SCOUT TIMEOUT", "hint": "per repo",
     "about": "A scout that overruns is dropped and its repo simply contributes "
              "nothing to the board."},

    # --- servers ------------------------------------------------------------
    {"key": "MINIAPP_ENABLE", "type": "bool", "live": False,
     "group": "SERVERS", "label": "MINI APP", "hint": "the Telegram panel and its tunnel",
     "about": "Off, no tunnel client is required at all. The panel's HTTP server and "
              "its tunnel are started once at boot, so this waits for a restart."},
    {"key": "MINIAPP_TUNNEL", "type": "enum", "live": False, "choices": ("cloudflare", "tailscale"),
     "group": "SERVERS", "label": "MINI APP TUNNEL", "hint": "how the phone reaches the Mini App",
     "about": "cloudflare needs its port 7844 to get out of this network. tailscale (Funnel) "
              "needs only 443 and keeps one address for good: install it with `brew install "
              "tailscale`, then sign in and enable Funnel once with the links the bridge gives. "
              "The tunnel opens at boot, so this waits for a restart."},
    {"key": "TAILSCALE_HOSTNAME", "type": "str", "live": False,
     "group": "SERVERS", "label": "TAILSCALE NAME", "hint": "first part of the Funnel address",
     "about": "With MINI APP TUNNEL on tailscale, the Mini App lives at "
              "https://<this>.<your tailnet>.ts.net. Used when this machine first signs in."},
    {"key": "TAILSCALE_BIN", "type": "str", "live": True,
     "group": "SERVERS", "label": "TAILSCALE BINARY", "hint": "the tailscale command",
     "about": "Bare name resolves on PATH. Set an absolute path if it lives somewhere "
              "a non-login shell won't find."},
    {"key": "TAILSCALED_BIN", "type": "str", "live": True,
     "group": "SERVERS", "label": "TAILSCALED BINARY", "hint": "the Tailscale daemon",
     "about": "The bridge runs its own, in userspace mode beside any VPN. Bare name "
              "resolves on PATH."},
    {"key": "MINIAPP_PORT", "type": "int", "live": False, "min": 1, "max": 65535,
     "group": "SERVERS", "label": "MINI APP PORT", "hint": "local bind port behind the tunnel",
     "about": "Bound once at boot."},
    {"key": "DASH_ENABLE", "type": "bool", "live": False,
     "group": "SERVERS", "label": "DASHBOARD", "hint": "this dashboard, on localhost",
     "about": "Switching this off and restarting takes away the surface you are "
              "reading — you would set it back in .env."},
    {"key": "DASH_PORT", "type": "int", "live": False, "min": 1, "max": 65535,
     "group": "SERVERS", "label": "DASHBOARD PORT", "hint": "127.0.0.1 only, never tunneled",
     "about": "Bound once at boot. The dashboard is localhost-only by design; the host "
              "is not settable."},
    {"key": "LANDING_PORT", "type": "int", "live": False, "min": 1, "max": 65535,
     "group": "SERVERS", "label": "LANDING PORT", "hint": "the marketing page, locally",
     "about": "Serves site/dist so the landing page can be looked at without "
              "deploying. Bound once at boot."},
    {"key": "BRIDGE_DB", "type": "path", "live": False,
     "group": "SERVERS", "label": "SESSION STORE", "hint": "SQLite file behind every conversation",
     "about": "The source of truth for sessions, turns and events, kept in $HOME "
              "outside the repo at mode 600. Opened once at boot; pointing it "
              "elsewhere starts an empty history."},

    # --- tunnel -------------------------------------------------------------
    {"key": "PREVIEW_HOSTNAME", "type": "str", "live": False,
     "group": "TUNNEL", "label": "PANEL HOSTNAME", "hint": "stable URL for the Mini App panel",
     "about": "The name is historical — it fronts the panel, not /preview. Unset, the "
              "panel falls back to a throwaway quick tunnel whose hostname changes "
              "every restart, breaking every panel link already sent to Telegram."},
    {"key": "TUNNEL_NAME", "type": "str", "live": False,
     "group": "TUNNEL", "label": "TUNNEL NAME", "hint": "the named tunnel to run",
     "about": "Provisioned once with the provider's API, together with its DNS record."},
    {"key": "TUNNEL_ID", "type": "str", "live": False,
     "group": "TUNNEL", "label": "TUNNEL ID", "hint": "its uuid",
     "about": "Returned when the tunnel is created."},
    {"key": "TUNNEL_CREDENTIALS_FILE", "type": "path", "live": False,
     "group": "TUNNEL", "label": "CREDENTIALS FILE", "hint": "lets the client run it locally",
     "about": "Git-ignored, in $HOME. Without it the named tunnel can't be run and the "
              "panel falls back to a quick tunnel."},
    {"key": "TUNNEL_CONFIG_FILE", "type": "path", "live": False,
     "group": "TUNNEL", "label": "CONFIG FILE", "hint": "optional client config",
     "about": "Passed to the tunnel client when set."},

    # The rivendell PR-review plugin used to live here as a flat RIVENDELL_*
    # block, but one bridge now serves several Rivendells (prod, local,
    # staging), which a flat key list can't hold. Its config moved to its own
    # keyed store (bridge/rivendell_instances.py), edited from the dashboard's
    # PLUGINS tab; the .env RIVENDELL_* values still seed the first instance.
)

_BY_KEY = {s["key"]: s for s in SETTINGS}
_lock = threading.Lock()
_cache: "dict | None" = None

# What `config` held before anything here touched it: the environment's answer,
# or the code default. Clearing an override falls back to this, so .env stays the
# floor under every saved value. Captured at import, before the first apply().
_BASE = {s["key"]: getattr(config, s.get("attr", s["key"]), None) for s in SETTINGS}
# Was it the environment that said so, or the code default? config collapses the
# two, so the distinction has to be read from os.environ while it still means
# what it meant at boot.
_FROM_ENV = {s["key"]: s["key"] in os.environ for s in SETTINGS}


def _path() -> str:
    """Beside the DB — but the DB the *environment* named, not the live one. This
    file is what makes BRIDGE_DB overridable, so following its own override would
    move it out from under itself and lose every setting on the next boot."""
    return os.path.join(os.path.dirname(_BASE["BRIDGE_DB"] or "") or ".",
                        "env_settings.json")


def _load() -> dict:
    global _cache
    if _cache is None:
        try:
            with open(_path()) as f:
                raw = json.load(f)
            _cache = {k: v for k, v in (raw or {}).items() if k in _BY_KEY}
        except (OSError, ValueError, AttributeError):
            _cache = {}
    return _cache


def _truthy(v) -> bool:
    if isinstance(v, bool):
        return v
    return str(v).strip().lower() not in ("0", "false", "no", "")


def coerce(spec: dict, raw):
    """The stored JSON value as the type `config` holds. Raises ValueError."""
    kind = spec["type"]
    if kind == "bool":
        return _truthy(raw)
    if kind == "int":
        try:
            n = int(str(raw).strip())
        except (TypeError, ValueError):
            raise ValueError(f"{spec['key']} must be a whole number")
        if "min" in spec and n < spec["min"]:
            raise ValueError(f"{spec['key']} must be at least {spec['min']}")
        if "max" in spec and n > spec["max"]:
            raise ValueError(f"{spec['key']} must be at most {spec['max']}")
        return n
    if kind == "enum":
        s = str(raw).strip()
        if s not in spec["choices"]:
            raise ValueError(f"{spec['key']} must be one of {', '.join(spec['choices'])}")
        return s
    if kind == "path":
        return os.path.expanduser(str(raw).strip())
    if kind == "csvint":
        try:
            return {int(x) for x in str(raw).replace(" ", "").split(",") if x}
        except ValueError:
            raise ValueError(f"{spec['key']} must be comma-separated numbers")
    return str(raw)                      # str | text | secret


def _derive() -> None:
    """Values config computes from another setting, recomputed after a change so
    an override can't leave the pair disagreeing."""
    config.API = f"https://api.telegram.org/bot{config.TOKEN}"
    config.UPLOAD_DIR = os.path.join(config.BASE_PATH, ".bridge_uploads")


def apply() -> None:
    """Write every saved override onto `config`, and every unsaved one back to
    what the environment said. Consumers read `config.X` per call, so this is the
    whole mechanism — call it at boot and after any change."""
    with _lock:
        saved = dict(_load())
    for spec in SETTINGS:
        key, attr = spec["key"], spec.get("attr", spec["key"])
        value = _BASE[key]
        if key in saved:
            try:
                value = coerce(spec, saved[key])
            except ValueError:
                pass                     # a corrupt entry falls back, never crashes boot
        setattr(config, attr, value)
    _derive()


def get(key: str):
    """The effective value of one setting."""
    spec = _BY_KEY[key]
    return getattr(config, spec.get("attr", key), None)


def set_value(key: str, raw) -> None:
    """Save an override; None clears it back to the environment's answer."""
    spec = _BY_KEY.get(key)
    if spec is None:
        raise ValueError(f"unknown setting {key!r}")
    if raw is not None:
        if not str(raw).strip() and not spec.get("allow_empty") and spec["type"] != "str":
            raise ValueError(f"{key} cannot be empty")
        coerce(spec, raw)                # validate before persisting
    global _cache
    with _lock:
        cur = dict(_load())
        if raw is None:
            cur.pop(key, None)
        else:
            cur[key] = raw if isinstance(raw, (bool, int)) else str(raw)
        _cache = cur
        try:
            os.makedirs(os.path.dirname(_path()), exist_ok=True)
            with open(_path(), "w") as f:
                json.dump(cur, f, indent=1)
            os.chmod(_path(), 0o600)     # it can hold the bot token
        except OSError:
            pass                         # the in-memory value still holds for this process
    apply()
    _side_effects(key)


def _side_effects(key: str) -> None:
    """Live consequences beyond a config attribute. Settings whose consumer is a
    long-lived thread (not a per-call config read) would get nudged here so a
    save takes effect now rather than on the next start. Never raises: the save
    itself already succeeded.

    Nothing here does that today — the rivendell plugin, which used to, now owns
    its own store and panel (bridge/rivendell_instances.py) and nudges its
    worker manager from there. The hook stays for the next setting that needs
    it."""
    return


def _shown(spec: dict, value):
    """What the UI may see. A secret is never returned in full."""
    if spec["type"] == "secret":
        s = str(value or "")
        return f"…{s[-4:]}" if len(s) > 4 else ("set" if s else "")
    if spec["type"] == "csvint":
        return ", ".join(str(n) for n in sorted(value or ()))
    if spec["type"] == "bool":
        return bool(value)
    return value


def state() -> list[dict]:
    """Every setting with its current answer and where that answer came from,
    except the rows a plugin owns while it isn't installed (hidden_env_keys)."""
    with _lock:
        saved = _load()
    hidden = integrations.hidden_env_keys()
    out = []
    for spec in SETTINGS:
        key = spec["key"]
        if key in hidden:
            continue
        value = get(key)
        out.append({
            "key": key,
            "label": spec["label"],
            "group": spec["group"],
            "type": spec["type"],
            "live": spec["live"],
            "hint": spec["hint"],
            "about": spec["about"],
            "value": _shown(spec, value),
            "source": "saved" if key in saved else ("env" if _FROM_ENV[key] else "default"),
            "default": _shown(spec, _BASE[key]),
            **({"choices": list(spec["choices"])} if "choices" in spec else {}),
            **({"unit": spec["unit"]} if "unit" in spec else {}),
            **({"placeholder": spec["placeholder"]} if "placeholder" in spec else {}),
        })
    return out
