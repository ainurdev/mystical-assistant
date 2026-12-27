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

## Live records

Diagnosing something a live session did: `~/.bridge_state/` holds `flows.json` (flow steps),
`preview_queue.json` (queued prompts, with times) and `mystical.log`. Open `bridge.db` with
`sqlite3 "file:$HOME/.bridge_state/bridge.db?immutable=1"`, which can miss the newest writes.

## Tests

```sh
PATH=$HOME/.cache/mystical-test-venv/bin:$PATH python3 -m pytest tests/ -q -n 8
                                   # backend; ~2 min on 8 workers (pytest-xdist), 7-10 min without -n;
                                   # the venv holds pytest (the Mac's Homebrew python3 has none); make it once:
                                   # python3 -m venv ~/.cache/mystical-test-venv && ~/.cache/mystical-test-venv/bin/pip install pytest pytest-xdist pyflakes
npm run check                      # in bridge/dashboard/web or bridge/miniapp/web: tsc + every *.check.ts
```

A push runs both of these on what it sends (`.githooks/pre-push`, on with
`git config core.hooksPath .githooks`; ~5 min, more while another
suite runs, so an agent pushes in the background)
and refuses a red one.

Anything red is your change: run a red test alone first, then check the **bridge-tests**
skill for the few known to flake or hang. Test env is pinned in `tests/conftest.py`, never
in a test module (`tests/test_conventions.py` enforces it).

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
- **bridge-tests** — known flaky/hanging tests, and why test env lives in conftest.
- **mystical-assistant-design** — the CRT-HUD brand system, tokens, components.
