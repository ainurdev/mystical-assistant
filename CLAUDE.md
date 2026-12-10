# mystical-assistant

A bridge that runs Claude Code on this machine, driven from three surfaces:
a **Telegram bot** (`bridge/dispatch.py`), a **Telegram Mini App**
(`bridge/miniapp/`, port 8787), and a **localhost dashboard**
(`bridge/dashboard/`, port 8790). Landing page on 8791. Python stdlib only on
the backend — no framework, no ORM, no async runtime. On macOS, **Mystical.app**
(`macos/`, Swift, system frameworks only) wraps the dashboard in a native window
+ menu bar; `macos/probe.sh` snapshots it without Screen Recording permission,
`macos/capture.sh` captures the real screen through the app (it holds that
permission; a session's shell never can), and `cd macos && swift test` runs its tests.
On Windows (the bridge in WSL), **Mystical.exe** (`windows/app`, C#, WinForms +
WebView2, Microsoft frameworks only) is the same shell, built on the Windows side
by `windows/build.sh` through `dotnet.exe`; `windows/probe.sh` snapshots it,
`windows/capture.sh` captures the real screen through it, and
`windows/build.sh --check` plus `node windows/shim.check.mjs` run its checks.
On a Linux desktop, **linux/window.py** (system python3 + GTK 3/WebKitGTK 4.1, no
build) is the same window: links go to the desktop's default browser, the page
draws its title bar (`isLinuxApp()`), and `mystical app` puts it in the app
launcher. `tests/test_linux_window.py` covers its link policy; the GTK half was
checked on a private Xvfb + dbus-run-session, never the user's own display.

## The one thing that bites everyone

**The running bridge is a snapshot of the code from when it launched.** A
committed fix does nothing until the bridge restarts, and restarting is not
`mystical restart` when you are a session *inside* that bridge — you share its
systemd cgroup and would kill yourself mid-turn. The dashboard's ⟳ (right rail,
above the changelog) shows what's on disk but not running and makes it live: point
the user at it rather than restarting. Details: the **bridge-ship** skill.

## Tests

```sh
PATH=$HOME/.cache/mystical-test-venv/bin:$PATH python3 -m pytest tests/ -q -n 6
                                   # backend; ~2 min on 6 workers (pytest-xdist), 7-10 min without -n;
                                   # the venv holds pytest (the Mac's Homebrew python3 has none); make it once:
                                   # python3 -m venv ~/.cache/mystical-test-venv && ~/.cache/mystical-test-venv/bin/pip install pytest pytest-xdist pyflakes
npm run check                      # in bridge/dashboard/web or bridge/miniapp/web: tsc + every *.check.ts
```

A push runs both of these on what it sends (`.githooks/pre-push`, on with
`git config core.hooksPath .githooks`; ~5 min, so give an agent's push a 10-minute timeout)
and refuses a red one.

Anything red is your change, on macOS too, with one check first: run a red test alone.
Two time real threads and fail when the machine is busy (both pass alone):
`test_rivendell_channel.py::test_a_question_nobody_answers_fails_the_run` and
`test_logostyle.py::test_a_failed_call_says_why_and_keeps_what_landed`. If the suite hangs on macOS at
`test_device_setup.py::test_a_wall_the_hidden_user_gets_through_comes_down_and_set_up_fails_closed[8787]`
(it did twice on 2026-10-20; cause not found, and the test opens no port), `--deselect` it.

`tests/conftest.py` pins the environment **before** `bridge.config` is imported,
because config freezes every setting into module constants at import time. A
test that imports `bridge.config` (directly or transitively) before conftest's
pins would run against your real `~/.bridge_state` DB, your real accounts, and
your real chat-id allow-list. Never add env setup inside a test module's
preamble — put it in conftest, above the first bridge import.

## Conventions

- **`shortcut:` comments (older ones say `ponytail:`) are load-bearing.** They mark a
  deliberate shortcut and name its ceiling. Don't "fix" one without reading what it defers; `/ponytail-debt`
  harvests them.
- **Module docstrings carry the design rationale** — the *why not* as much as the
  what. Read the docstring before changing a module; write one for a new one.
- Specs and plans live in `docs/superpowers/{specs,plans}/slug.md` — named by topic, no date prefix (git has the date, and you search by subject).
- Per-repo runtime state (git-ignored) goes in `.mystical/`: `dev.log`,
  `learn/` lessons, design-sync state, `docs/` for reports and other markdown
  written to be read. It self-ignores from git (`.mystical/.gitignore` is
  `*`), so anything that must survive in the repo — specs, plans, releases —
  stays in `docs/`.
- No external MCP servers load by default (startup cost) — the `mcp-on` skill
  turns one on for a session.

## Project skills

- **bridge-worktree** — where feature work lives, and keeping its data off the live DB.
- **bridge-ship** — build, restart, and confirm a change is actually live.
- **bridge-feature-slice** — wiring a capability across all three surfaces.
- **bridge-eyes** — screenshotting/driving the UIs headlessly to verify frontend work.
- **mystical-assistant-design** — the CRT-HUD brand system, tokens, components.
