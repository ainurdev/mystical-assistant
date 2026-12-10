# Design browser: a real browser in the design view

## Why

The design view shows a live page through `bridge/design_proxy.py`: an iframe on a loopback
port of its own. The page then runs on `localhost:<proxy port>`, not its real origin, so calls
to its real API with credentials fail CORS, sign-ins on another domain leave the proxy, and
agents' `drive_page` starts on a fresh profile every run. We want the design view to *be* a
browser: real origin, storage that survives until someone presses Clear, and agents driving
the same browser the user is looking at.

## Two engines, one view

A **view** is one chat's browser: one tab the user sees in the design view, which the chat's
agents drive. Its id is the chat's store session id (a helper drives its parent's view).
Storage belongs to the **project** (one profile per project root): cookies ignore ports, so
two projects on `localhost:3000` and `localhost:5173` would otherwise overwrite each other.

| | Streamed (`stream`) | Native (`native`) |
|---|---|---|
| Runs | Chromium on the bridge machine, headless, one per project profile | A second web view inside the desktop app, laid over the design pane |
| Where | Every surface: dashboard tab, desktop apps, Mini App | Mystical.app (WKWebView), Mystical.exe (WebView2), Linux window (WebKitGTK) |
| User sees | JPEG frames (CDP `Page.startScreencast`) drawn on a canvas; input sent back | The page itself |
| Agent input | CDP `Input.*`: trusted events | Script events (`isTrusted` false); Windows can use CDP through WebView2 |
| Storage | `<state>/design-browser/<project-slug>/` | The shell's data store keyed by the project's profile id |

The two never share storage: WebKit and Chromium store it differently, and two browsers can't
hold one profile. Switching modes says so.

**Mode** resolves as: the mode the view was last switched to (by the user's switch button or
an agent) → the default in SETTINGS → SYSTEM → RUNS → BROWSER (`DESIGN_BROWSER`, `stream` or
`native`; default `stream`). Native needs a desktop app showing the view; with none attached,
the agent's call runs streamed and is told so.

The old proxy stays as the fallback for a machine with no Chromium installed.

## Bridge

- `bridge/cdp.py`: a small Chrome DevTools Protocol client over `bridge/wsutil.py`.
- `bridge/design_browser.py`: engines (launch, idle shutdown, per-project profile), views
  (target, screencast subscribers, console/network buffers), the native relay (orders out
  to whichever page has the view attached, results back), modes, clear storage, and every
  agent action written once against a small engine interface (`eval`, `click_at`, `type`,
  `key`, `screenshot`, `navigate`, ...).
- `bridge/design_browser.js`: the helper both engines inject: `outline()` (page as text with
  `[e12]` refs), `find(target)`, `rect(target)`, script-event fallbacks for click/type/key,
  and a console/error buffer for native mode.

Targets an agent can give: a ref from `read` (`e12`), visible text (`text=Sign in`), a
`/regex/`, or a CSS selector.

## Socket: `/ws/browser?view=<id>&token=<dash token>`

Same Host/Origin/token gate as the terminal socket.

Bridge → page, text frames (JSON):
- `{t:"state", mode, url, title, tabs:[{id,url,title,active}], canBack, canForward, loading}`
- `{t:"frame", m}`: a message from the design tools script in the page
- `{t:"order", id, op, ...}` (native mode): an order for the shell; the page answers
  `{t:"result", id, result}` or `{t:"result", id, error}`
- `{t:"mode", mode, by:"agent"|"user", note}`

Bridge → page, binary frames: one JPEG screencast frame each (stream mode).

Page → bridge (JSON): `hello {native: bool, engine, w, h, dpr}`, `resize {w,h,dpr}`,
`mouse {type: down|up|move, x, y, button, clicks, mods}`, `wheel {x,y,dx,dy}`,
`key {type: down|up, key, code, text, keyCode, mods}`, `insert {text}`,
`nav {url}`, `back`, `forward`, `reload`, `tab {id}`, `post {m}` (to the design tools),
`result {id, ...}`, `native_state {url, title, canBack, canForward, loading}`.

## Page ↔ shell (native mode)

Page → shell: `window.webkit.messageHandlers.mysticalView.postMessage(msg)` (the Windows shim
provides the same object). Shell → page: `window.__mysticalView(msg)`.

Ops, each `{op, id, view, ...}`; the shell answers `{id, result}` or `{id, error}` through
`__mysticalView`:

| op | fields | does |
|---|---|---|
| `hello` | | result `{engine, ops:[...], version}` |
| `attach` | `profile, url, rect:{x,y,w,h}, script` | create the view (or reuse it), data store for `profile`, inject `script` at document start in the top frame after defining `window.__mysticalPost`, load `url`, place it at `rect` (CSS px in the dashboard's viewport) |
| `rect` | `rect` | move/resize |
| `visible` | `on` | hide or show without destroying |
| `navigate` | `url` | load |
| `back` / `forward` / `reload` / `stop` | | |
| `eval` | `js` | evaluate `js` (an expression returning a string) in the page; result is that string |
| `snapshot` | | result: `data:image/png;base64,...` of what's visible |
| `clear` | `profile` | delete all website data for the profile |
| `detach` | | destroy the view |
| `cdp` | `method, params` | Windows only: `CallDevToolsProtocolMethodAsync`; result is its JSON |

Events the shell sends unasked: `{view, ev:"state", url, title, canBack, canForward, loading}`
on every navigation/title change, and `{view, ev:"frame", m}` when the page calls
`window.__mysticalPost(m)`. Popups (`window.open`, `target=_blank`) load in the same view.

## Agent tool: `browser`

One tool (so it costs one description per turn), `action` picks:
`open {url}`, `read`, `click {target}`, `type {target, text, submit}`, `key {key}`,
`scroll {dy | target}`, `screenshot`, `eval {js}`, `back`, `forward`, `reload`, `tabs`,
`tab {id}`, `console`, `network`, `clear_storage {both}`, `mode {mode}`. Optional `mode` on
any call. `open` also puts a card in the chat that opens the view. Switching mode adds a row
to the chat so the user knows why their page changed. A short line in the prompt pack points
agents at it; the `design-browser` skill (installable from the catalog) holds the longer
when-to-switch guidance.

## Not built (shortcuts)

- Clipboard copy out of the streamed page, file uploads, drag and drop, IME composition (text
  arrives as `insert`).
- Native views sit above the dashboard: anything the dashboard draws over the stage (the
  comment editor) docks beside it instead.
- Native popups load in the same view, so an OAuth flow that needs `window.opener` breaks
  there; streamed mode keeps real popups as tabs.
