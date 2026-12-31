"""
claude_telegram_bridge.py — entry point
=======================================
A remote dev workflow over Telegram, backed by Claude Code on your machine, with a
Telegram **Mini App** control panel. The implementation lives in the `bridge/`
package; this file just wires it together and runs the Telegram long-poll loop.

From your phone:
  - /projects   browse folders under BASE_PATH and pick one
  - /app        open the Mini App: project picker + prompt+screenshots (live stream)
                + dev server controls + logs + preview link
  - /server     start the project's dev server   · /logs   recent output
  - /preview    public link to the running server · <message> prompt Claude Code

On your machine (printed on startup, localhost only, never tunneled):
  - Dashboard at http://127.0.0.1:8790/?token=… — a full desktop Claude client
    (per-project sessions, prompts + cards, model/effort, server/preview controls)
    with live per-session/project Claude streams and dev-server logs side by side.

Conversations are the single source of truth in a SQLite store (~/.bridge_state/),
shared by the bot, the Mini App, and the dashboard. Configure via run.sh
(TELEGRAM_BOT_TOKEN, BASE_PATH, ALLOWED_CHAT_IDS, EXTRA_CLAUDE_ARGS, DASH_PORT, …).
Design: docs/superpowers/specs/unified-sessions-dashboard-design.md

Requirements
------------
- Python 3.10+, `pip install requests`
- `claude` CLI installed and logged in (auth is reused; no API key).
- A tunnel client for /preview and the Mini App panel (./setup.sh installs it).
- Mini App + Dashboard UIs built once:
    npm --prefix bridge/miniapp/web ci   && npm --prefix bridge/miniapp/web run build
    npm --prefix bridge/dashboard/web ci && npm --prefix bridge/dashboard/web run build
- POSIX (macOS / Linux) for /server process-group control.

>>> Read the SECURITY section at the bottom before exposing this. <<<
"""

import time

_STARTED = time.monotonic()   # start-up is timed from here (bridge/reports.py phase)

import json
import os
import signal
import threading
import sys

from bridge import dotenv  # noqa: E402  before config: a ⟳ (os.execv) keeps the old environment

dotenv.load(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

from bridge import (acp_setup, automations, callreview, config, devserver, dream, envsettings, landing, limits,
                    native_activity, notices, onboard, panellink, profiles, pubsub, queue_manager, rebase, recovery,
                    report, reports, rivendell, run_api, runner, selfupdate, state, store,
                    tgboard, tghold, tgtopics, tickets, toolsets, tunnel, whatsnew)
from bridge.dispatch import handle_callback, menu, on_message, on_stop
from bridge.telegram import send, set_commands, tg


def _setup_miniapp():
    if not config.MINIAPP_ENABLE:
        print("Mini App disabled (MINIAPP_ENABLE=0).")
        return
    # initData is signed with the bot token; without one the HMAC key is a public
    # constant, so a tokenless panel would be a tunnel with no lock on it.
    if not config.TOKEN:
        print("Mini App needs a bot token — skipped.")
        return
    from bridge.miniapp import server as miniapp
    if not miniapp.web_built():
        print("⚠️  Mini App UI not built — run:\n"
              "    npm --prefix bridge/miniapp/web ci && "
              "npm --prefix bridge/miniapp/web run build\n"
              "    (the panel will return 503 until then)")
    miniapp.start()
    proc, url = tunnel.open_panel_tunnel(config.MINIAPP_PORT)
    threading.Thread(target=_keep_tunnel, name="panel-tunnel", daemon=True).start()
    if not url:
        # Said to the chat too once the bot is up (_on_hold).
        print(f"⚠️  Mini App tunnel failed: {tunnel.last_failure or 'no reason given'} "
              "Retrying every minute; panel on localhost until then.")
        return
    state.miniapp_url = url
    state.miniapp_tunnel_proc = proc
    print(f"Mini App live: {url}")


_TUNNEL_CHECK = 60.0
# Checks in a row the public address must fail (with this machine online) before
# the tunnel is reopened: one slow answer is not a dead tunnel.
_TUNNEL_MISSES = 3
# Failed opens in a row double the wait before the next one, up to this. Each
# quick-tunnel request counts against trycloudflare's rate limit, failed ones too,
# so a retry every minute kept the panel on 429 all day (2026-12-17).
_TUNNEL_BACKOFF_MAX = 16 * 60.0


def _keep_tunnel():
    """Bring the panel's tunnel back when it fails at start, its client dies, or
    its address stops answering. Before this a failed start left the panel off
    until the next restart, and Telegram's button on the last run's dead address
    (ERR_NAME_NOT_RESOLVED on the phone, 2026-12-10). A client that outlived a
    network drop kept running on an address that no longer answered (2026-12-11),
    so the public address is checked too (bridge/panellink.py). A new address goes
    on the chats' button, and in a fresh message, when this machine answers the bot.
    Failed opens back off (_TUNNEL_BACKOFF_MAX): retrying every minute kept
    trycloudflare rate-limiting us (429, 2026-12-17)."""
    misses = 0
    fails = 0
    while True:
        # Funnel has no such limit, and its failures wait on a step you take (a
        # sign-in, enabling Funnel): it tries again every minute.
        backoff = 1 if config.MINIAPP_TUNNEL == "tailscale" else 2 ** fails
        time.sleep(min(_TUNNEL_CHECK * backoff, _TUNNEL_BACKOFF_MAX))
        if state.shutting_down:
            return
        proc = state.miniapp_tunnel_proc
        if proc is not None and proc.poll() is None:
            if not state.miniapp_url or panellink.answers(state.miniapp_url):
                misses = 0
                continue
            if not panellink.online():
                continue               # this machine is offline: not the tunnel's fault
            misses += 1
            if misses < _TUNNEL_MISSES:
                continue
            print(f"Mini App address stopped answering: {state.miniapp_url}; reopening the tunnel")
            proc.terminate()
        misses = 0
        proc, url = tunnel.open_panel_tunnel(config.MINIAPP_PORT)
        if not url:
            fails += 1
            panellink.down(tunnel.last_failure, tell=tghold._role == tghold.HOLDING)
            continue
        fails = 0
        state.miniapp_tunnel_proc, state.miniapp_url = proc, url
        print(f"Mini App live again: {url}")
        if tghold._role == tghold.HOLDING:
            _panel_buttons()
            panellink.announce(url)


def _panel_buttons():
    """Every allowed chat's menu button on this machine's Mini App."""
    for chat in config.ALLOWED_CHAT_IDS:
        tg("setChatMenuButton", chat_id=chat, menu_button=json.dumps(
            {"type": "web_app", "text": "🛠 Open Panel", "web_app": {"url": state.miniapp_url}}))


def _on_hold(note: str):
    """This machine answers the bot from here on (bridge/tghold.py): who it is, the "/"
    menu, the chats' panel button on this machine's Mini App, and the note, if any."""
    if not config.ALLOWED_CHAT_IDS:
        return
    me = tg("getMe")
    if me:
        print(f"Bridge online as @{me.get('username')}  base={config.BASE_PATH}")
        onboard.ensure_profile(config.TOKEN)   # picture + description, if still blank
        tgtopics.boot(me)              # a thread per session, when BotFather has topics on
        set_commands(menu())           # the "/" menu, from /help
    else:
        print("⚠️  Telegram unreachable — check token/network; "
              "retrying via long-poll.", file=sys.stderr)
    if state.miniapp_url:
        _panel_buttons()
        panellink.announce(state.miniapp_url)
    elif config.MINIAPP_ENABLE and config.TOKEN:
        panellink.down(tunnel.last_failure, tell=True)
    for chat in config.ALLOWED_CHAT_IDS:
        if note:
            send(chat, note)


def _setup_dashboard():
    if not config.DASH_ENABLE:
        return
    from bridge.dashboard import server as dash
    if not dash.web_built():
        print("⚠️  Dashboard UI not built — run:\n"
              "    npm --prefix bridge/dashboard/web ci && "
              "npm --prefix bridge/dashboard/web run build")
    dash.start()
    url = f"http://{config.DASH_HOST}:{config.DASH_PORT}/"
    if config.DASH_TOKEN:
        url += f"?token={config.DASH_TOKEN}"
    print(f"Dashboard (localhost only): {url}")


def _setup_landing():
    if not landing.built():
        print("Landing page not built (npm --prefix site run build) — not served.")
        return
    landing.start(config.LANDING_PORT)
    print(f"Landing page (localhost only): http://127.0.0.1:{config.LANDING_PORT}/")


# A stray stop. Which signal stopped us (0: none), and the exit that tells launchd
# to start us again. `mystical stop` unloads the agent, so its SIGTERM stays stopped
# whatever we exit with; `mystical restart` and the ⟳ never get here.
_stop_signal = 0
STRAY_STOP_EXIT = 75


def _under_launchd() -> bool:
    """Whether launchd runs this process as the Mystical agent (bridge/startup.py)."""
    from bridge import startup
    return os.environ.get("XPC_SERVICE_NAME") == startup.BRIDGE_LABEL and os.getppid() == 1


def _stray_exit() -> "int | None":
    """The exit code for a stop nobody asked for, where launchd is there to answer it."""
    if _stop_signal and not selfupdate.restart_requested and _under_launchd():
        return STRAY_STOP_EXIT
    return None


def _on_stop_signal(signum, frame):
    global _stop_signal
    # Flag first, then unwind: runner threads watching their Claude child die must
    # already see shutting_down, or they'd record the killed turn as an error and
    # startup recovery would find nothing to resume.
    if state.shutting_down:
        # Already unwinding: a second signal (two RESTART clicks) raising inside
        # _shutdown would skip the rest of it and the re-exec, and systemd counts
        # a SIGINT death as clean, so Restart=on-failure would leave us down.
        return
    _stop_signal = signum
    state.shutting_down = True
    raise KeyboardInterrupt


def _shutdown():
    state.shutting_down = True
    # Whatever can start a run goes first (start_streaming_job refuses from here
    # on too), so no claude spawns after stop_children's snapshot, and the
    # RESTART overlay stops getting answers from this dying process.
    # Unconditional, like start(): PLUGINS-tab instances run without RIVENDELL_ENABLE.
    rivendell.stop()
    from bridge import node_cloudflare, node_peer
    node_peer.stop()
    node_cloudflare.stop()
    if config.MINIAPP_ENABLE:
        from bridge.miniapp import server as miniapp
        miniapp.stop()
    if config.DASH_ENABLE:
        from bridge.dashboard import server as dash
        dash.stop()
    # Then the streaming runs' Claude children, by us: with KillMode=mixed the stop
    # signal reaches this process alone, so each dies after the flag is up and its
    # runner thread leaves the turn for boot recovery. It also covers selfupdate's
    # in-place re-exec, which nothing else stops them for — recovery would resume
    # sessions their old claude was still writing. Only runs in runner._jobs: a
    # free agent's opencode and run_blocking's one-shots (bot turns, titles,
    # commit messages) aren't there. systemd SIGKILLs those once we exit, and an
    # in-place re-exec leaves them running.
    runner.stop_children()
    from bridge import gateway_tools
    gateway_tools.stop_checks()      # run_checks' processes: each leads a group of its own
    native_activity.stop()
    devserver.stop_all()      # every registered dev server, not just the primary
    landing.stop()
    tghold.stop()             # whether this machine held the bot, for a quick restart to keep it
    pubsub.shutdown()
    if state.miniapp_tunnel_proc and state.miniapp_tunnel_proc.poll() is None:
        state.miniapp_tunnel_proc.terminate()


def main():
    reports.STARTED = _STARTED
    reports.phase("imports")
    # A thread back from a disk or database call waits this long for a busy one to give up the
    # GIL, each time: at Python's 5 ms a page opening beside one busy thread took 4.8 s, now 2.1 s
    # (2026-12-30; most of Sentry's slow calls came several at once).
    sys.setswitchinterval(0.0005)
    # Before anything reads config: the SYSTEM tab's saved settings go on top of
    # what .env said, so the checks below and every server started here see them.
    envsettings.apply()
    from bridge import node_trust
    if node_trust.telegram_off() and config.TOKEN:
        # `mystical setup` said no Telegram on this machine (a node another machine
        # drives): no bot, and so no Mini App and its public tunnel either.
        config.TOKEN = ""
        print("Telegram is off on this machine (mystical setup): no bot, no Mini App.")
    if config.TOKEN:
        # Before anything below can send: a machine standing by sends nothing.
        tghold.boot(_on_hold)
    selfupdate.boot()              # the tree this process runs: what the rail's ⟳ diffs against
    reports.boot()                 # a team install's crashes to Sentry; the gate holds until the next start
    if not os.path.isdir(config.BASE_PATH):
        sys.exit(f"BASE_PATH does not exist: {config.BASE_PATH}")
    signal.signal(signal.SIGINT, _on_stop_signal)
    signal.signal(signal.SIGTERM, _on_stop_signal)   # bare `kill` now shuts down cleanly too
    store.init()
    if moved := rebase.boot():     # BASE_PATH changed: stored project keys follow their folders
        print(f"Projects folder moved {moved['old']} → {moved['new']}: {moved['sessions']} sessions re-keyed.")
    reports.phase("store")
    profiles.seed_defaults()       # one profile per login, the first boot only
    # Discovery mode exists to learn a chat id off an incoming message; with no
    # bot there is no message to learn it from, and stopping here would leave a
    # dashboard-only install with no dashboard.
    if config.TOKEN and not config.ALLOWED_CHAT_IDS:
        # Mid-setup at a terminal: an unreachable Telegram is worth stopping for.
        me = tg("getMe")
        if not me:
            sys.exit("Could not reach Telegram. Check the token / network.")
        print(f"Bridge online as @{me.get('username')}  base={config.BASE_PATH}")
        onboard.ensure_profile(config.TOKEN)   # picture + description, if still blank
        print("⚠️  No ALLOWED_CHAT_IDS — DISCOVERY mode (won't execute Claude).")
        recovery.recover()             # flip restart-orphaned turns (no resume in discovery)
    else:
        # Off-thread before anything blocking: `claude mcp list` health-checks
        # every configured server, and the first run needs that list to build its
        # deny rules. Started here it finishes while the servers below come up,
        # instead of stalling the first turn the user sends.
        toolsets.warm()
        acp_setup.warm()               # fetch pinned agent CLIs (Kimi Code) before a turn needs them
        # Dashboard first: the login launcher blocks on this port, and the Mini
        # App's tunnel below spends seconds registering + settling before it
        # returns. Nothing here reads the tunnel's URL at start-up.
        _setup_dashboard()
        _setup_miniapp()
        _setup_landing()
        from bridge import node_cloudflare, node_peer
        node_peer.start()              # the node port, when `mystical setup` opened one (bridge/node_peer.py)
        node_cloudflare.start()        # and the way in through Cloudflare, off unless someone turned it on
        from bridge import node_mirror
        node_mirror.watch()            # turns paired nodes start in our chats, followed here (node_run.adopt)
        reports.phase("servers listening")   # the last, the first session list, sends start-up: bridge
        native_activity.start()        # tail live VS Code/terminal sessions
        resumed = recovery.recover()   # resume turns a restart interrupted (--resume + nudge)
        if resumed:
            print(f"↻ Auto-resumed {resumed} interrupted session(s) after restart.")
        limits.boot()                  # re-arm sessions parked on a usage-limit reset
        queue_manager.get().kick()     # start what a restart left queued (a wake refused mid-shutdown)
        tickets.boot()                 # judge ticket turns that ended unheard, then start what's ready
        if config.TOKEN:
            report.boot()              # Monday-morning weekly report (catches up a dark Monday)
            notices.watch_quiet()      # what quiet hours held, in one message as they end
            tgboard.watch()            # the Live board: one pinned widget that follows the running turns
        dream.boot()                   # nightly per-repo digest (catches up a night asleep)
        automations.boot()             # your timers, listeners and commands that run agents
        callreview.boot()              # a laggy Osanwe call of yours, reviewed on Telegram (off until set up)
        run_api.boot()                 # other programs' runs: publish the address, pick up what a restart left
        whatsnew.boot()                # what the last update changed, and new notes, into the changelog
        whatsnew.watch()               # hourly look upstream: what a waiting update brings, before it's taken
        # Always reconcile: the enabled set lives per-instance in the instances
        # store (dashboard PLUGINS tab), not in the RIVENDELL_ENABLE env flag —
        # which now only seeds the migrated "production" instance. start()
        # first clears what a bridge stopped mid-run left of teammates' device
        # runs, then dials every enabled instance (none, when nothing is) the
        # moment the bridge is up, without waiting for a settings save.
        rivendell.start()              # rivendell-api agent websocket client(s)
        # Telegram LAST: the login launcher blocks on the dashboard port above,
        # and a cold boot's not-yet-ready network must not gate the window. The
        # hello (getMe, the menu, the panel button) is _on_hold's, run by the poll
        # loop once this machine holds the bot; a failed getMe is a warning, not
        # an exit, and the dashboard works either way.
        if config.TOKEN:
            if tghold.status()["role"] != tghold.HOLDING:
                print("Telegram: another machine shared this bot; looking whether it answers it now…")
        else:
            print(f"Bridge online — dashboard only, no Telegram  base={config.BASE_PATH}")

    offset = 0
    try:
        while not config.TOKEN:
            signal.pause()     # dashboard-only: nothing to poll, wait for the stop signal
        while True:
            for upd in tghold.updates(offset):
                offset = upd["update_id"] + 1
                try:
                    if "callback_query" in upd:
                        handle_callback(upd["callback_query"])
                    elif "message" in upd:
                        if not tgboard.pin_line(upd["message"]):   # the board's own pin line goes
                            on_message(upd["message"])
                    elif "widget_query" in upd:
                        tgboard.on_query(upd["widget_query"])   # a tap on the Live board
                    elif "stopped_message_generation" in upd:
                        on_stop(upd["stopped_message_generation"])   # Stop under a live answer
                except Exception as e:  # noqa: BLE001
                    print(f"[handler] {e}", file=sys.stderr)
    except KeyboardInterrupt:
        print("\nShutting down…")
    finally:
        _shutdown()
    # The dashboard's "update" pulled new commits and asked for a restart: re-exec
    # now that everything is stopped, so the fresh code runs in this same PID.
    if selfupdate.restart_requested:
        if selfupdate.claude_update_requested:
            print("↻ Updating Claude Code…")
            selfupdate.run_claude_update()
        print("↻ Restarting after update…")
        selfupdate.exec_self()
    # A signal that was no restart, under launchd: someone ran
    # `kill` on us (a chat freeing "its" ports did, three times in one afternoon). The
    # agent's KeepAlive only answers an unsuccessful exit, so a clean 0 here left
    # Mystical down until somebody noticed.
    if code := _stray_exit():
        print(f"Stopped by {signal.Signals(_stop_signal).name}, not by `mystical stop`: "
              "exiting non-zero so launchd starts Mystical again.")
        sys.exit(code)


if __name__ == "__main__":
    main()

# ============================================================================
# SECURITY — read this
# ============================================================================
# Whoever is in ALLOWED_CHAT_IDS can run Claude Code AND start dev servers on this
# machine — via the bot AND via the Mini App. Both share the same chat-id trust
# boundary (the Mini App additionally verifies Telegram's signed initData). With
# --dangerously-skip-permissions that means arbitrary command execution. Mitigations:
#   1. Keep ALLOWED_CHAT_IDS locked to your own chat id(s). Never leave empty in
#      production — discovery mode is for setup only (Mini App stays off then).
#   2. Treat TELEGRAM_BOT_TOKEN as a secret (it also signs initData). run.sh is
#      git-ignored; keep it chmod 600.
#   3. The Mini App HTTP server binds 127.0.0.1 only; its sole ingress is the
#      public tunnel, and unauthenticated requests get 401.
#   4. Pick your permission posture deliberately (acceptEdits vs skip-perms).
#   5. RUN_TIMEOUT kills a Claude run that goes silent; keep it sane.
# ============================================================================
