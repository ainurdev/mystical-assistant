"""The design browser: a real browser in the design view, which the user and the chat's agents share.

The design view used to show a live page through a proxy (bridge/design_proxy.py), so the page ran
on the proxy's origin: credentialed calls to its real API failed CORS and a sign-in on another
domain left it. Here the page runs in a real browser on its real origin, in one of two engines
(docs/superpowers/specs/design-browser.md):

  stream  Chromium on this machine, headless, one per project, its profile kept under
          <state>/design-browser/. The design view draws its screencast frames and sends input
          back over /ws/browser. Works on every surface, and agents get real input over CDP.
  native  A second web view inside the desktop app, laid over the design view (Mystical.app,
          Mystical.exe, the Linux window). The page itself, no pixels. The bridge reaches it
          through the dashboard page that attached it: orders go out on that page's socket, the
          page hands them to its shell and sends the answer back. No app keeps a connection of
          its own, and a view only exists while someone is looking at it.

A view is one chat's browser: one tab the user sees, which every agent in the chat drives (a
helper drives its parent's). Storage is the project's, since cookies ignore ports and two projects
on localhost would otherwise trample each other's. The two engines never share storage: WebKit and
Chromium keep it differently. Clear removes it, from a button or an agent.

Mode: what the view was last switched to (user or agent), else DESIGN_BROWSER. An agent asking
for native with no app attached runs streamed and is told so.

shortcut: a dialog (alert/confirm/prompt) in the streamed page is accepted at once and noted in the
console, so neither the user nor an agent can answer no; draw it in the view if that bites.
shortcut: file choosers, drag and drop and copying out of the streamed page aren't wired.
shortcut: views live in memory: after a bridge restart a chat's browser opens fresh at the board's
address, though its profile (sign-ins, storage) is on disk and survives. Stdlib only.
"""

import base64
import collections
import hashlib
import json
import os
import re
import shutil
import subprocess
import threading
import time
import urllib.parse

from bridge import cdp, config, wsutil

MODES = ("stream", "native")
IDLE_S = 1800                 # an engine nobody looks at or drives for this long is stopped
ORDER_S = 30                  # a native order's answer
SETTLE_S = 8                  # waiting for a page to settle after an action
_HELPER_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "design_browser.js")
_lock = threading.RLock()
_engines: dict = {}           # project root -> Engine
_views: dict = {}             # session id -> View
_pending_native_clear: set = set()   # profile ids to clear in the next native view that attaches


class Refused(ValueError):
    """A sentence for whoever asked: what to change."""


def helper() -> str:
    with open(_HELPER_PATH, encoding="utf-8") as f:
        return f.read()


def later(script: str) -> str:
    """The design tools need the document, which a script injected at document start runs before."""
    if not script:
        return ""
    return ("(function(){var run=function(){\n" + script + "\n};if(document.readyState==='loading')"
            "document.addEventListener('DOMContentLoaded',run,{once:true});else run();})();")


def default_mode() -> str:
    m = str(getattr(config, "DESIGN_BROWSER", "stream") or "stream").lower()
    return m if m in MODES else "stream"


def profile_id(root: str) -> str:
    """The project's storage name, the same in every engine and every app."""
    return "p-" + hashlib.sha1(os.path.realpath(root).encode()).hexdigest()[:16]


def stream_dir(root: str) -> str:
    name = re.sub(r"[^a-z0-9]+", "-", os.path.basename(os.path.realpath(root)).lower()).strip("-")[:40] or "project"
    return os.path.join(os.path.dirname(config.BRIDGE_DB), "design-browser", f"{name}-{profile_id(root)[2:10]}")


def normalize(url: str) -> str:
    """An address as typed: localhost:5173 is http, example.com is https; about:blank as it is."""
    v = str(url or "").strip()
    if v in ("about:blank", ""):
        return "about:blank"
    from bridge.design_proxy import normalize as _n
    try:
        return _n(v)
    except ValueError as e:
        raise Refused(str(e)) from None


# ---- the streamed engine ---------------------------------------------------------------------

class Tab:
    def __init__(self, target: str, session: str, url: str = ""):
        self.target, self.session, self.url, self.title = target, session, url, ""
        self.loading = False
        self.script_id = ""
        self.loaded = threading.Event()


class Engine:
    """One headless Chromium on one project's profile."""

    def __init__(self, root: str):
        self.root = root
        self.dir = stream_dir(root)
        self.proc: "subprocess.Popen | None" = None
        self.conn: "cdp.Conn | None" = None
        self.used = time.time()
        self.tabs: dict = {}          # session id -> Tab
        self.by_target: dict = {}     # target id -> Tab
        self.claimed: set = set()     # target ids this module made itself
        self.last_view: "View | None" = None
        self.lock = threading.RLock()

    def alive(self) -> bool:
        return bool(self.conn and not self.conn.closed and self.proc and self.proc.poll() is None)

    def ensure(self) -> "Engine":
        with self.lock:
            if self.alive():
                return self
            self.stop()
            from bridge import site_browser
            binary = site_browser.chromium()
            if not binary:
                raise Refused("No Chromium is installed for the streamed browser. Install it with "
                              "`npx playwright install chromium`, or switch the design browser to native.")
            os.makedirs(self.dir, exist_ok=True)
            port_file = os.path.join(self.dir, "DevToolsActivePort")
            try:
                os.remove(port_file)
            except OSError:
                pass
            args = [binary, "--headless=new", f"--user-data-dir={self.dir}", "--remote-debugging-port=0",
                    "--remote-debugging-address=127.0.0.1", "--no-first-run", "--no-default-browser-check",
                    "--disable-features=Translate,MediaRouter,OptimizationHints", "--password-store=basic",
                    "--use-mock-keychain", "--hide-crash-restore-bubble", "about:blank"]
            if hasattr(os, "geteuid") and os.geteuid() == 0:
                args.insert(1, "--no-sandbox")
            self.proc = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                         stderr=subprocess.DEVNULL, start_new_session=True)
            deadline = time.time() + 20
            line = []
            while time.time() < deadline:
                if self.proc.poll() is not None:
                    raise Refused("The streamed browser quit as it started.")
                try:
                    with open(port_file, encoding="utf-8") as f:
                        line = f.read().split()
                    if len(line) >= 2:
                        break
                except OSError:
                    pass
                time.sleep(0.1)
            if len(line) < 2:
                self.stop()
                raise Refused("The streamed browser never opened its debugging port.")
            self.conn = cdp.Conn(f"ws://127.0.0.1:{line[0]}{line[1]}")
            for ev, fn in (("Target.targetCreated", self._created), ("Target.targetInfoChanged", self._changed),
                           ("Target.targetDestroyed", self._destroyed), ("*", self._event)):
                self.conn.on(ev, fn)
            self.conn.call("Target.setDiscoverTargets", {"discover": True})
            self.used = time.time()
            return self

    def stop(self) -> None:
        with self.lock:
            if self.conn:
                try:
                    self.conn.call("Browser.close", timeout=3)
                    # It answers before Chrome writes its storage; a SIGTERM now loses localStorage.
                    if self.proc:
                        self.proc.wait(5)
                except (cdp.CDPError, subprocess.TimeoutExpired):
                    pass
                self.conn.close()
            if self.proc and self.proc.poll() is None:
                self.proc.terminate()
                try:
                    self.proc.wait(5)
                except subprocess.TimeoutExpired:
                    self.proc.kill()
            self.conn, self.proc = None, None
            self.tabs.clear()
            self.by_target.clear()
        for v in views_of(self.root):
            v.tabs, v.active = [], None

    def call(self, method: str, params: "dict | None" = None, session: "str | None" = None, timeout: float = cdp.CALL_S) -> dict:
        self.used = time.time()
        if not self.conn:
            raise cdp.CDPError("The browser isn't running.")
        return self.conn.call(method, params, session, timeout)

    # -- tabs --------------------------------------------------------------------------------
    def new_tab(self, view: "View", url: str) -> Tab:
        self.ensure()
        tid = self.call("Target.createTarget", {"url": "about:blank"})["targetId"]
        with self.lock:
            self.claimed.add(tid)
        tab = self.attach(view, tid)
        if url and url != "about:blank":
            # The tab's own about:blank load can land after a navigation sent too early and cancel it.
            deadline = time.time() + 3
            while time.time() < deadline:
                try:
                    r = self.call("Runtime.evaluate", {"expression": "location.href + ' ' + document.readyState",
                                                       "returnByValue": True}, tab.session, timeout=3)
                    if str((r.get("result") or {}).get("value") or "") == "about:blank complete":
                        break
                except cdp.CDPError:
                    pass
                time.sleep(0.05)
            self.call("Page.navigate", {"url": url}, tab.session)
        return tab

    def attach(self, view: "View", target: str) -> Tab:
        session = self.call("Target.attachToTarget", {"targetId": target, "flatten": True})["sessionId"]
        tab = Tab(target, session)
        with self.lock:
            self.tabs[session] = tab
            self.by_target[target] = tab
        view.tabs.append(tab)
        view.active = tab
        self.last_view = view
        for m in ("Page.enable", "Runtime.enable", "Network.enable"):
            self.call(m, {}, session)
        self.call("Runtime.addBinding", {"name": "__mysticalPost"}, session)
        self.call("Page.setLifecycleEventsEnabled", {"enabled": True}, session)
        # Every view's tab acts focused, so pages behind another one still run as if looked at.
        self.call("Emulation.setFocusEmulationEnabled", {"enabled": True}, session)
        view.inject(tab)
        view.emulate(tab)
        return tab

    def _created(self, p, _s, _m) -> None:
        info = p.get("targetInfo") or {}
        if info.get("type") != "page":
            return
        tid, opener = info.get("targetId"), info.get("openerId")

        def adopt():
            time.sleep(0.3)          # createTarget's answer may still be on its way
            with self.lock:
                if tid in self.claimed or tid in self.by_target:
                    return
                owner = self.by_target.get(opener).view if opener in self.by_target else None
            # Only a popup of one of our tabs: the browser's own startup tab has no opener.
            # shortcut: a noopener popup has no openerId either, so it isn't adopted.
            if owner is None:
                return
            try:
                with self.lock:
                    self.claimed.add(tid)
                self.attach(owner, tid)
                owner.restream()
                owner.broadcast_state()
            except cdp.CDPError:
                pass
        if tid:
            threading.Thread(target=adopt, daemon=True).start()

    def _changed(self, p, _s, _m) -> None:
        info = p.get("targetInfo") or {}
        tab = self.by_target.get(info.get("targetId"))
        if tab:
            tab.url, tab.title = info.get("url") or tab.url, info.get("title") or tab.title
            if tab.view:
                tab.view.broadcast_state()

    def _destroyed(self, p, _s, _m) -> None:
        tid = p.get("targetId")
        with self.lock:
            tab = self.by_target.pop(tid, None)
            self.claimed.discard(tid)
            if tab:
                self.tabs.pop(tab.session, None)
        if tab and tab.view:
            v = tab.view
            if tab in v.tabs:
                v.tabs.remove(tab)
            if v.active is tab:
                v.active = v.tabs[-1] if v.tabs else None
                v.restream()
            v.broadcast_state()

    def _event(self, p, session, method) -> None:
        tab = self.tabs.get(session) if session else None
        if tab and tab.view:
            tab.view.on_event(tab, method, p)


Tab.view = None  # set by View when it adopts a tab


# ---- a chat's view ---------------------------------------------------------------------------

class Sub:
    """One design view's socket."""

    def __init__(self, sock, view: "View"):
        self.sock, self.view = sock, view
        self.lock = threading.Lock()
        self.native = False
        self.attached = False
        self.ops: list = []
        self.engine = ""
        self.size = (1280, 800, 1.0)
        self.closed = False
        self.orders: dict = {}
        self.pending: "bytes | None" = None
        self.said_hello = False

    def send(self, payload, binary: bool = False, drop: bool = False) -> bool:
        """Send one message. With drop (screencast frames), a frame that arrives while the socket is
        busy waits as `pending` and only the newest is kept, so a slow reader skips frames but never
        ends on a stale one: a still page sends nothing after its last frame."""
        if self.closed:
            return False
        data = payload if binary else json.dumps(payload).encode()
        frame = wsutil.encode_frame(data, wsutil.OP_BINARY if binary else wsutil.OP_TEXT)
        if drop:
            self.pending = frame
            frame = None
            if not self.lock.acquire(blocking=False):
                return False                # whoever holds the socket sends it when done
        else:
            self.lock.acquire()
        while True:
            try:
                if frame is not None:
                    self.sock.sendall(frame)
                while self.pending is not None:
                    f, self.pending = self.pending, None
                    self.sock.sendall(f)
            except OSError:
                self.closed = True
                return False
            finally:
                self.lock.release()
            # A frame set aside between the last check and the release: take the socket back for it.
            if self.pending is None or not self.lock.acquire(blocking=False):
                return True
            frame = None

    def streams(self) -> bool:
        """Shown the streamed engine: anything but a desktop app showing (or about to show) its native view.
        A browser tab can't be native, so it streams whatever the mode."""
        return not self.attached and (self.view.mode_now() == "stream" or not self.native)

    def order(self, op: str, **kw):
        """Have this page's shell do `op` and wait for its answer."""
        oid = os.urandom(6).hex()
        ev, box = threading.Event(), {}
        self.orders[oid] = (ev, box)
        try:
            if not self.send({"t": "order", "id": oid, "op": op, **kw}):
                raise Refused("The desktop app's design view closed.")
            if not ev.wait(ORDER_S):
                raise Refused(f"The desktop app didn't answer {op} within {ORDER_S} s.")
        finally:
            self.orders.pop(oid, None)
        if box.get("error"):
            raise Refused(str(box["error"]))
        return box.get("result")


class View:
    def __init__(self, sid: str, root: str):
        self.sid, self.root = sid, root
        self.mode: "str | None" = None
        self.tabs: list = []
        self.active: "Tab | None" = None
        self.subs: list = []
        self.script = ""
        self.last_url = ""
        self.size = (1280, 800, 1.0)
        self.console = collections.deque(maxlen=200)
        self.network = collections.deque(maxlen=200)
        self.frame = b""
        self.frame_seq = 0
        self.frame_cv = threading.Condition()
        self.native_state: dict = {}
        self.casting: "Tab | None" = None
        self.lock = threading.RLock()

    # -- engines ------------------------------------------------------------------------------
    def engine(self) -> Engine:
        with _lock:
            e = _engines.get(self.root)
            if e is None:
                e = _engines[self.root] = Engine(self.root)
        return e

    def mode_now(self) -> str:
        return self.mode or default_mode()

    def native_sub(self) -> "Sub | None":
        for s in reversed(self.subs):
            if s.native and s.attached and not s.closed:
                return s
        return None

    def tab(self, url: str = "") -> Tab:
        """The tab on screen, opened if there's none."""
        e = self.engine().ensure()
        with self.lock:
            if self.active and self.active.session in e.tabs:
                return self.active
            self.tabs, self.active = [], None
            tab = e.new_tab(self, url or self.last_url or "about:blank")
            tab.view = self
        self.restream()
        return tab

    def inject(self, tab: Tab) -> None:
        e = self.engine()
        src = "window.__mysticalProxied=1;\n" + helper() + "\n" + later(self.script)
        if tab.script_id:
            try:
                e.call("Page.removeScriptToEvaluateOnNewDocument", {"identifier": tab.script_id}, tab.session)
            except cdp.CDPError:
                pass
        tab.script_id = e.call("Page.addScriptToEvaluateOnNewDocument", {"source": src}, tab.session).get("identifier", "")
        try:
            e.call("Runtime.evaluate", {"expression": src}, tab.session, timeout=5)
        except cdp.CDPError:
            pass

    def set_script(self, script: str) -> None:
        if not script or script == self.script:
            return
        self.script = script
        e = self.engine()
        if e.alive():
            for t in list(self.tabs):
                t.view = self
                try:
                    self.inject(t)
                except cdp.CDPError:
                    pass

    def emulate(self, tab: Tab) -> None:
        w, h, dpr = self.size
        try:
            self.engine().call("Emulation.setDeviceMetricsOverride",
                               # Not `mobile`: that zooms a page without a viewport tag out, and then a
                               # tap's coordinates no longer land where the picture shows the thing.
                               {"width": int(w), "height": int(h), "deviceScaleFactor": dpr, "mobile": False}, tab.session)
        except cdp.CDPError:
            pass

    def resize(self, w, h, dpr) -> None:
        w, h = max(200, min(int(w or 1280), 3840)), max(200, min(int(h or 800), 2400))
        dpr = max(1.0, min(float(dpr or 1), 2.0))
        if (w, h, dpr) == self.size:
            return
        self.size = (w, h, dpr)
        if self.active and self.engine().alive():
            self.emulate(self.active)
            self.restream()

    # -- screencast ---------------------------------------------------------------------------
    def watching(self) -> bool:
        return any(s.streams() for s in self.subs if not s.closed) or self.polled_at > time.time() - 10

    polled_at = 0.0

    def restream(self) -> None:
        e = self.engine()
        want = self.active if self.watching() else None
        if self.casting and (self.casting is not want or want is None):
            try:
                e.call("Page.stopScreencast", {}, self.casting.session, timeout=5)
            except cdp.CDPError:
                pass
            self.casting = None
        if want and e.alive():
            w, h, dpr = self.size
            try:
                # A background tab doesn't paint, so it sends no frames: the one on screen comes first.
                e.call("Page.bringToFront", {}, want.session, timeout=5)
                if self.casting is want:
                    e.call("Page.stopScreencast", {}, want.session, timeout=5)   # new size: start again
                try:
                    e.call("Page.startScreencast", {"format": "jpeg", "quality": 72, "maxWidth": int(w * dpr),
                                                    "maxHeight": int(h * dpr), "everyNthFrame": 1}, want.session, timeout=5)
                except cdp.CDPError as err:
                    if "already active" not in str(err):
                        raise
                self.casting = want
                shot = e.call("Page.captureScreenshot", {"format": "jpeg", "quality": 72}, want.session, timeout=10)
                self._frame(base64.b64decode(shot.get("data") or ""))
            except cdp.CDPError:
                pass

    def _title(self, tab: Tab) -> None:
        """The target's own title can lag the page's: ask the page."""
        try:
            r = self.engine().call("Runtime.evaluate", {"expression": "document.title", "returnByValue": True}, tab.session, timeout=5)
            tab.title = str((r.get("result") or {}).get("value") or tab.title)
        except cdp.CDPError:
            pass
        self.broadcast_state()

    def _recast(self, tab: Tab) -> None:
        time.sleep(0.05)
        if tab is not self.active:
            return
        self.casting = None
        try:
            self.restream()
        except (Refused, cdp.CDPError):
            pass

    def _frame(self, jpeg: bytes) -> None:
        if not jpeg:
            return
        with self.frame_cv:
            self.frame = jpeg
            self.frame_seq += 1
            self.frame_cv.notify_all()
        for s in list(self.subs):
            if s.streams():
                s.send(jpeg, binary=True, drop=True)

    # -- events from the page -----------------------------------------------------------------
    def on_event(self, tab: Tab, method: str, p: dict) -> None:
        e = self.engine()
        if method == "Page.screencastFrame":
            try:
                e.conn.send("Page.screencastFrameAck", {"sessionId": p.get("sessionId")}, tab.session)
            except (cdp.CDPError, AttributeError):
                pass
            if tab is self.active:
                self._frame(base64.b64decode(p.get("data") or ""))
        elif method == "Runtime.bindingCalled" and p.get("name") == "__mysticalPost":
            try:
                m = json.loads(p.get("payload") or "null")
                if isinstance(m, str):
                    m = json.loads(m)
            except ValueError:
                return
            if tab is self.active:
                self.broadcast({"t": "frame", "m": m})
        elif method == "Runtime.consoleAPICalled" and p.get("type") in ("error", "warning", "assert"):
            text = " ".join(str(a.get("value", a.get("description", ""))) for a in p.get("args") or [])
            self.console.append({"kind": p["type"], "text": text[:500], "at": time.time()})
        elif method == "Runtime.exceptionThrown":
            d = p.get("exceptionDetails") or {}
            self.console.append({"kind": "exception", "text": str((d.get("exception") or {}).get("description") or d.get("text"))[:500], "at": time.time()})
        elif method == "Network.responseReceived":
            r = p.get("response") or {}
            if int(r.get("status") or 0) >= 400:
                self.network.append({"kind": "network", "text": f"{r.get('status')} {r.get('url', '')[:300]}", "at": time.time()})
        elif method == "Network.loadingFailed" and not p.get("canceled"):
            self.network.append({"kind": "network", "text": f"failed {p.get('errorText')} ({p.get('type', '')})", "at": time.time()})
        elif method == "Page.frameNavigated" and not (p.get("frame") or {}).get("parentId"):
            tab.url = (p.get("frame") or {}).get("url") or tab.url
            if tab is self.active and self.watching():
                # A new document (a cross-process one especially) drops the screencast: start it again,
                # off this reader thread, which the call's answer has to come back on.
                threading.Thread(target=self._recast, args=(tab,), daemon=True).start()
            if tab is self.active and tab.url.startswith("http"):
                self.last_url = tab.url
            self.broadcast_state()
        elif method == "Page.frameStartedLoading":
            tab.loading = True
            tab.loaded.clear()
            self.broadcast_state()
        elif method in ("Page.loadEventFired", "Page.frameStoppedLoading"):
            tab.loading = False
            tab.loaded.set()
            threading.Thread(target=self._title, args=(tab,), daemon=True).start()
        elif method == "Page.javascriptDialogOpening":
            self.console.append({"kind": "dialog", "text": f"{p.get('type')}: {p.get('message', '')[:300]} (accepted)", "at": time.time()})
            threading.Thread(target=lambda: e.call("Page.handleJavaScriptDialog",
                                                   {"accept": True, "promptText": p.get("defaultPrompt", "")}, tab.session),
                             daemon=True).start()

    # -- telling the design views ---------------------------------------------------------------
    def broadcast(self, msg: dict) -> None:
        for s in list(self.subs):
            s.send(msg)

    def state(self) -> dict:
        mode = self.mode_now()
        if mode == "native" and self.native_sub():
            ns = self.native_state
            return {"t": "state", "mode": mode, "default": default_mode(), "url": ns.get("url", ""), "title": ns.get("title", ""),
                    "tabs": [], "canBack": bool(ns.get("canBack")), "canForward": bool(ns.get("canForward")),
                    "loading": bool(ns.get("loading")), "profile": profile_id(self.root)}
        a = self.active
        return {"t": "state", "mode": mode, "default": default_mode(), "url": a.url if a else self.last_url,
                "title": a.title if a else "", "loading": bool(a and a.loading), "profile": profile_id(self.root),
                "tabs": [{"id": t.target, "url": t.url, "title": t.title, "active": t is a} for t in self.tabs],
                "canBack": True, "canForward": True}

    def broadcast_state(self) -> None:
        self.broadcast(self.state())

    def set_mode(self, mode: str, by: str, note: str = "") -> None:
        if mode not in MODES:
            raise Refused(f"mode is one of {', '.join(MODES)}.")
        self.mode = mode
        self.broadcast({"t": "mode", "mode": mode, "by": by, "note": note})
        self.restream()
        self.broadcast_state()


def views_of(root: str) -> list:
    with _lock:
        return [v for v in _views.values() if v.root == root]


def view(sid: str, root: str) -> View:
    with _lock:
        v = _views.get(sid)
        if v is None or v.root != root:
            v = _views[sid] = View(sid, root)
        return v


# ---- drivers: the same actions in each engine ---------------------------------------------------

_KEYS = {"Enter": (13, "Enter", "\r"), "Tab": (9, "Tab", ""), "Escape": (27, "Escape", ""), "Backspace": (8, "Backspace", ""),
         "Delete": (46, "Delete", ""), "ArrowUp": (38, "ArrowUp", ""), "ArrowDown": (40, "ArrowDown", ""),
         "ArrowLeft": (37, "ArrowLeft", ""), "ArrowRight": (39, "ArrowRight", ""), "Home": (36, "Home", ""),
         "End": (35, "End", ""), "PageUp": (33, "PageUp", ""), "PageDown": (34, "PageDown", ""), "Space": (32, "Space", " ")}
# Editing shortcuts don't act from a synthetic key event alone: Chrome wants the command named.
_COMMANDS = {"a": "selectAll", "c": "copy", "x": "cut", "v": "paste", "z": "undo", "y": "redo"}


def commands(key: str, mods: int) -> list:
    """The editing command a Control/Meta shortcut means, for Input.dispatchKeyEvent."""
    k = str(key or "").lower()
    if not mods & 6 or mods & 1 or k not in _COMMANDS:
        return []
    return ["redo"] if k == "z" and mods & 8 else [_COMMANDS[k]]


_MODS = {"Alt": 1, "Control": 2, "Ctrl": 2, "Meta": 4, "Cmd": 4, "Shift": 8}


def key_events(combo: str) -> list:
    """CDP Input.dispatchKeyEvent params for a key or a combo like Control+a, in order."""
    parts = [p for p in str(combo or "").split("+") if p] or [""]
    if combo.endswith("++"):
        parts = parts[:-1] + ["+"]
    *mods, key = parts
    bits = 0
    for m in mods:
        if m not in _MODS:
            raise Refused(f"Unknown modifier {m}: use Control, Alt, Shift or Meta.")
        bits |= _MODS[m]
    if key in _KEYS:
        code, name, text = _KEYS[key]
        keyname = " " if key == "Space" else key
    elif len(key) == 1:
        code, name, text, keyname = ord(key.upper()), ("Key" + key.upper()) if key.isalpha() else ("Digit" + key if key.isdigit() else ""), key, key
    elif re.fullmatch(r"F\d{1,2}", key):
        code, name, text, keyname = 111 + int(key[1:]), key, "", key
    else:
        raise Refused(f"Unknown key {key!r}: use names like Enter, Tab, Escape, ArrowDown, or one character.")
    if bits & ~8:
        text = ""                    # a shortcut, not typing
    down = {"type": "keyDown" if text else "rawKeyDown", "key": keyname, "code": name, "windowsVirtualKeyCode": code,
            "modifiers": bits}
    if text:
        down["text"] = text
    if commands(keyname, bits):
        down["commands"] = commands(keyname, bits)
    return [down, {"type": "keyUp", "key": keyname, "code": name, "windowsVirtualKeyCode": code, "modifiers": bits}]


class Driver:
    """What an action needs from an engine. eval answers the string the expression returns."""
    mode = ""

    def __init__(self, v: View):
        self.v = v

    def helper(self, fn: str, *args):
        got = self.eval(helper() + f"\n;window.__mv({', '.join(json.dumps(a) for a in (fn, *args))})")
        try:
            out = json.loads(got or "null") or {}
        except ValueError:
            raise Refused(f"The page answered something unreadable: {str(got)[:200]}") from None
        if out.get("error"):
            raise Refused(out["error"])
        return out.get("ok")

    def settle(self, before: str = "") -> None:
        deadline = time.time() + SETTLE_S
        time.sleep(0.25)
        while time.time() < deadline:
            try:
                st = self.helper("state")
                if st.get("ready") == "complete":
                    return
            except (Refused, cdp.CDPError):
                pass
            time.sleep(0.25)

    def url(self) -> str:
        try:
            return self.helper("state").get("url", "")
        except (Refused, cdp.CDPError):
            return ""


class StreamDriver(Driver):
    mode = "stream"

    def __init__(self, v: View, url: str = ""):
        super().__init__(v)
        self.tab = v.tab(url)
        self.e = v.engine()

    def call(self, method, params=None, timeout=cdp.CALL_S):
        return self.e.call(method, params or {}, self.tab.session, timeout)

    def eval(self, js: str) -> str:
        r = self.call("Runtime.evaluate", {"expression": js, "returnByValue": True, "awaitPromise": True}, timeout=20)
        if r.get("exceptionDetails"):
            d = r["exceptionDetails"]
            raise Refused(str((d.get("exception") or {}).get("description") or d.get("text"))[:600])
        val = (r.get("result") or {}).get("value")
        return val if isinstance(val, str) or val is None else json.dumps(val)

    def navigate(self, url: str) -> None:
        self.tab.loaded.clear()
        r = self.call("Page.navigate", {"url": url})
        if r.get("errorText"):
            raise Refused(f"{url} didn't load: {r['errorText']}")
        self.tab.loaded.wait(SETTLE_S * 2)

    def history(self, step: int) -> None:
        h = self.call("Page.getNavigationHistory")
        i = h.get("currentIndex", 0) + step
        entries = h.get("entries") or []
        if not 0 <= i < len(entries):
            raise Refused("There's no page that way in this tab's history.")
        self.call("Page.navigateToHistoryEntry", {"entryId": entries[i]["id"]})
        self.settle()

    def reload(self) -> None:
        self.call("Page.reload")
        self.settle()

    def click(self, target: str) -> dict:
        r = self.helper("rect", target)
        x, y = r["x"], r["y"]
        self.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": x, "y": y})
        self.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": x, "y": y, "button": "left", "buttons": 1, "clickCount": 1})
        self.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": x, "y": y, "button": "left", "buttons": 0, "clickCount": 1})
        return r

    def type(self, target: str, text: str, clear: bool) -> dict:
        got = self.helper("clearField" if clear and target else "focus", target) if target else {"about": "the focused element"}
        if clear and not target:
            for ev in key_events("Control+a") + key_events("Backspace"):
                self.call("Input.dispatchKeyEvent", ev)
        self.call("Input.insertText", {"text": text})
        return got

    def key(self, combo: str) -> None:
        for ev in key_events(combo):
            self.call("Input.dispatchKeyEvent", ev)

    def scroll(self, dy: int, target: str) -> dict:
        if target:
            return self.helper("scroll", 0, target)
        w, h, _ = self.v.size
        self.call("Input.dispatchMouseEvent", {"type": "mouseWheel", "x": w / 2, "y": h / 2, "deltaX": 0, "deltaY": dy})
        time.sleep(0.2)
        return self.helper("state")

    def screenshot(self, full: bool = False) -> bytes:
        p = {"format": "png"}
        if full:
            p["captureBeyondViewport"] = True
        return base64.b64decode(self.call("Page.captureScreenshot", p, timeout=30).get("data") or "")

    def logs(self, clear: bool) -> list:
        out = list(self.v.console) + list(self.v.network)
        if clear:
            self.v.console.clear()
            self.v.network.clear()
        return sorted(out, key=lambda r: r["at"])


class NativeDriver(Driver):
    mode = "native"

    def __init__(self, v: View, sub: Sub):
        super().__init__(v)
        self.sub = sub

    def eval(self, js: str) -> str:
        # Native engines evaluate an expression; the helper is statements, so wrap it.
        return self.sub.order("eval", js=f"(function(){{ {js.rsplit(';', 1)[0]}; return {js.rsplit(';', 1)[1]}; }})()"
                              if ";window.__mv(" in js else js)

    def cdp(self, method: str, params: dict):
        return self.sub.order("cdp", method=method, params=params)

    def navigate(self, url: str) -> None:
        self.sub.order("navigate", url=url)
        self.settle()

    def history(self, step: int) -> None:
        self.sub.order("back" if step < 0 else "forward")
        self.settle()

    def reload(self) -> None:
        self.sub.order("reload")
        self.settle()

    def click(self, target: str) -> dict:
        if "cdp" in self.sub.ops:
            r = self.helper("rect", target)
            for t, b in (("mousePressed", 1), ("mouseReleased", 0)):
                self.cdp("Input.dispatchMouseEvent", {"type": t, "x": r["x"], "y": r["y"], "button": "left", "buttons": b, "clickCount": 1})
            return r
        return self.helper("click", target)

    def type(self, target: str, text: str, clear: bool) -> dict:
        if "cdp" in self.sub.ops:
            got = self.helper("clearField" if clear and target else "focus", target) if target else {"about": "the focused element"}
            self.cdp("Input.insertText", {"text": text})
            return got
        return self.helper("type", target, text, clear)

    def key(self, combo: str) -> None:
        if "cdp" in self.sub.ops:
            for ev in key_events(combo):
                self.cdp("Input.dispatchKeyEvent", ev)
            return
        key_events(combo)            # checks the name
        self.helper("key", combo.split("+")[-1])

    def scroll(self, dy: int, target: str) -> dict:
        return self.helper("scroll", dy, target)

    def screenshot(self, full: bool = False) -> bytes:
        got = str(self.sub.order("snapshot") or "")
        return base64.b64decode(got.split(",", 1)[-1]) if got else b""

    def logs(self, clear: bool) -> list:
        return [{**r, "at": r.get("at", 0) / 1000} for r in self.helper("logs", clear) or []]


# ---- agent actions ------------------------------------------------------------------------------

ACTIONS = ("open", "read", "click", "type", "select", "key", "scroll", "screenshot", "eval", "back", "forward", "reload",
           "tabs", "tab", "console", "network", "clear_storage", "mode", "state")


def driver_for(v: View, mode: "str | None", url: str = "") -> "tuple[Driver, str]":
    """The engine this call runs in, and a sentence when it isn't the one asked for."""
    want = mode or v.mode_now()
    if want not in MODES:
        raise Refused(f"mode is one of {', '.join(MODES)}.")
    if want == "native":
        sub = v.native_sub()
        if sub:
            return NativeDriver(v, sub), ""
        return StreamDriver(v, url), ("No desktop app is showing this chat's browser in its native view, so this ran in the "
                                      "streamed browser (its own sign-ins and storage).")
    return StreamDriver(v, url), ""


def act(sid: str, root: str, a: dict) -> dict:
    """One agent action. Answers {text, image (png bytes), url, mode}; raises Refused."""
    action = str(a.get("action") or "")
    if action not in ACTIONS:
        raise Refused(f"action is one of: {', '.join(ACTIONS)}.")
    v = view(sid, root)
    if action == "mode":
        m = str(a.get("mode") or "")
        v.set_mode(m, "agent", str(a.get("why") or ""))
        extra = "" if m == "stream" or v.native_sub() else (" No desktop app is showing it natively yet: calls run streamed "
                                                             "until the user opens this chat's design view in the desktop app.")
        return {"text": f"The browser is {m} now. Its storage is separate from the other mode's.{extra}", "mode": m, "switched": True}
    if action == "clear_storage":
        which = "both" if a.get("both") else (a.get("mode") or v.mode_now())
        return {"text": clear(root, which), "mode": v.mode_now()}
    url = normalize(a["url"]) if action == "open" and a.get("url") else ""
    with v.lock:
        d, note = driver_for(v, a.get("mode"), url if action == "open" else "")
        text, image = run(d, action, a, url)
    if note:
        text = f"{note}\n{text}"
    if action == "open":
        v.last_url = url or v.last_url
    return {"text": text, "image": image, "mode": d.mode, "url": d.url()}


def run(d: Driver, action: str, a: dict, url: str) -> "tuple[str, bytes | None]":
    target = str(a.get("target") or "")
    shot = a.get("screenshot") is True
    if action == "open":
        if not url:
            raise Refused("open needs a url.")
        d.navigate(url)
        return f"Opened {d.url() or url}.\n\n{d.helper('outline', 6000)}", d.screenshot() if shot else None
    if action == "read":
        return d.helper("outline", int(a.get("max") or 12000)), d.screenshot() if shot else None
    if action == "screenshot":
        return f"Screenshot of {d.url()}.", d.screenshot(a.get("full") is True)
    if action == "eval":
        js = str(a.get("js") or "")
        if not js:
            raise Refused("eval needs js: an expression. Its value comes back as JSON.")
        got = d.eval(f"(function(){{ try {{ var v = ({js}); return JSON.stringify(v === undefined ? null : v); }} "
                     f"catch (e) {{ return JSON.stringify({{error: String(e && e.message || e)}}); }} }})()")
        return str(got)[:20000], None
    if action in ("back", "forward"):
        d.history(-1 if action == "back" else 1)
        return f"Now at {d.url()}.", d.screenshot() if shot else None
    if action == "reload":
        d.reload()
        return f"Reloaded {d.url()}.", d.screenshot() if shot else None
    if action in ("console", "network"):
        rows = [r for r in d.logs(a.get("clear") is True)
                if (r["kind"] == "network") == (action == "network")]
        if not rows:
            return f"No {'failed requests' if action == 'network' else 'console errors, warnings or exceptions'} so far.", None
        return "\n".join(f"{r['kind']}: {r['text']}" for r in rows[-60:]), None
    if action in ("tabs", "tab", "state"):
        v = d.v
        if action == "tab":
            if d.mode != "stream":
                raise Refused("The native view has one tab: popups open in it.")
            hit = next((t for t in v.tabs if t.target.startswith(str(a.get("id") or "-"))), None)
            if not hit:
                raise Refused("No tab has that id: call tabs.")
            v.active = hit
            v.restream()
            v.broadcast_state()
        st = v.state()
        lines = [f"Mode {st['mode']} (default {st['default']}). Now at {st['url'] or 'nothing yet'}."]
        lines += [f"{'*' if t['active'] else ' '} {t['id'][:8]} {t['title'][:60]} {t['url'][:120]}" for t in st["tabs"]]
        return "\n".join(lines), None
    before = d.url()
    if action == "click":
        if not target:
            raise Refused("click needs a target: a ref from read (e12), text=…, /regex/ or a CSS selector.")
        r = d.click(target)
        d.settle()
        said = f"Clicked {r.get('about')}." + (f" Careful: {r['covered']} was on top of it." if r.get("covered") else "")
    elif action == "type":
        if "text" not in a:
            raise Refused("type needs text.")
        r = d.type(target, str(a.get("text")), a.get("clear") is not False)
        if a.get("submit"):
            d.key("Enter")
            d.settle()
        said = f"Typed into {r.get('about')}." + (" Pressed Enter." if a.get("submit") else "")
    elif action == "select":
        r = d.helper("select", target, str(a.get("value") or ""))
        said = f"Chose {r.get('value')} in {r.get('about')}."
    elif action == "key":
        d.key(str(a.get("key") or ""))
        d.settle()
        said = f"Pressed {a.get('key')}."
    else:  # scroll
        r = d.scroll(int(a.get("dy") or 600), target)
        said = f"Scrolled{' to ' + target if target else ''}."
    after = d.url()
    if after and after != before:
        said += f" The page is now {after}."
    if a.get("read") is not False:
        try:
            said += "\n\n" + d.helper("outline", 6000)
        except (Refused, cdp.CDPError):
            pass
    return said, d.screenshot() if shot else None


def clear(root: str, which: str) -> str:
    """Delete the project's browser storage: stream, native or both."""
    done = []
    if which in ("stream", "both"):
        with _lock:
            e = _engines.get(root)
        reopen = [(v, v.active.url if v.active else v.last_url) for v in views_of(root)]
        if e:
            e.stop()
        shutil.rmtree(stream_dir(root), ignore_errors=True)
        for v, url in reopen:
            v.last_url = url if url and url.startswith("http") else v.last_url
            if any(x.streams() for x in v.subs):
                try:
                    v.tab(v.last_url)
                    v.broadcast_state()
                except (Refused, cdp.CDPError):
                    pass
        done.append("the streamed browser's")
    if which in ("native", "both"):
        pid = profile_id(root)
        sub = next((s for v in views_of(root) for s in v.subs if s.native and not s.closed), None)
        if sub:
            try:
                sub.order("clear", profile=pid)
                for v in views_of(root):
                    n = v.native_sub()
                    if n:
                        n.order("reload")
                done.append("the desktop app's")
            except Refused:
                _pending_native_clear.add(pid)
                done.append("the desktop app's (when it next opens this project's view)")
        else:
            _pending_native_clear.add(pid)
            done.append("the desktop app's (when it next opens this project's view)")
    if not done:
        raise Refused("which is stream, native or both.")
    return f"Cleared {' and '.join(done)} cookies, storage and cache for this project."


# ---- the design view's socket --------------------------------------------------------------------

def serve(sid: str, root: str, rfile, sock) -> None:
    """Run one /ws/browser socket until it closes (dashboard server hands it here after the 101)."""
    v = view(sid, root)
    sub = Sub(sock, v)
    v.subs.append(sub)
    sub.send({"t": "setup", "helper": helper(), "profile": profile_id(root), "mode": v.mode_now(), "default": default_mode()})
    try:
        while True:
            got = wsutil.decode_frame(rfile)
            if got is None:
                break
            op, payload = got
            if op == wsutil.OP_CLOSE:
                break
            if op == wsutil.OP_PING:
                with sub.lock:
                    sock.sendall(wsutil.encode_frame(payload, wsutil.OP_PONG))
                continue
            if op != wsutil.OP_TEXT:
                continue
            try:
                m = json.loads(payload)
            except ValueError:
                continue
            try:
                handle(v, sub, m)
            except (Refused, cdp.CDPError) as e:
                sub.send({"t": "error", "error": str(e)})
            except (TypeError, ValueError, KeyError) as e:
                sub.send({"t": "error", "error": f"Bad message: {e}"})
    except OSError:
        pass
    finally:
        sub.closed = True
        if sub in v.subs:
            v.subs.remove(sub)
        for ev, box in list(sub.orders.values()):
            box["error"] = "The design view closed."
            ev.set()
        try:
            v.restream()
        except (Refused, cdp.CDPError):
            pass


def _stream_ready(v: View, sub: Sub) -> "Tab | None":
    return v.tab() if sub.streams() else None


_BUTTONS = {0: "left", 1: "middle", 2: "right"}


def handle(v: View, sub: Sub, m: dict) -> None:
    t = m.get("t")
    if t == "hello":
        sub.said_hello = True
        sub.native = bool(m.get("native"))
        sub.ops = list(m.get("ops") or [])
        sub.engine = str(m.get("engine") or "")
        v.set_script(str(m.get("script") or ""))
        v.resize(m.get("w"), m.get("h"), m.get("dpr"))
        pid = profile_id(v.root)
        if sub.native and pid in _pending_native_clear:
            threading.Thread(target=_native_clear, args=(sub, pid), daemon=True).start()
        if sub.streams():
            url = str(m.get("url") or "")
            tab = v.tab(normalize(url) if url and not v.active else "")
            blank = not tab.url.startswith("http")
            if url and (blank or m.get("keep") and not _same_origin(tab.url, url)):
                v.engine().call("Page.navigate", {"url": normalize(url)}, tab.session)
            v.restream()
        sub.send(v.state())
        if v.frame and sub.streams():
            sub.send(v.frame, binary=True)
    elif t == "resize":
        v.resize(m.get("w"), m.get("h"), m.get("dpr"))
    elif t == "attached":
        sub.attached = bool(m.get("on"))
        v.restream()
        v.broadcast_state()
    elif t == "native_state":
        v.native_state = {k: m.get(k) for k in ("url", "title", "canBack", "canForward", "loading")}
        if str(m.get("url") or "").startswith("http"):
            v.last_url = str(m["url"])
        v.broadcast_state()
    elif t == "result":
        w = sub.orders.get(str(m.get("id")))
        if w:
            w[1].update({"result": m.get("result"), "error": m.get("error")})
            w[0].set()
    elif t == "mode":
        v.set_mode(str(m.get("mode") or ""), "user")
    elif t == "clear":
        sub.send({"t": "cleared", "text": clear(v.root, str(m.get("which") or v.mode_now()))})
    elif t in ("mouse", "wheel", "key", "insert", "nav", "back", "forward", "reload", "tab", "post", "stop"):
        if not sub.said_hello:
            return             # before hello there's no address yet, and opening a tab here would open a blank one
        tab = _stream_ready(v, sub)
        if not tab:
            return
        e = v.engine()
        s = tab.session
        if t == "mouse":
            kind = {"down": "mousePressed", "up": "mouseReleased", "move": "mouseMoved"}[m.get("type")]
            e.conn.send("Input.dispatchMouseEvent", {"type": kind, "x": float(m.get("x", 0)), "y": float(m.get("y", 0)),
                                                     "button": _BUTTONS.get(m.get("button"), "none") if kind != "mouseMoved" else ("left" if m.get("buttons") else "none"),
                                                     "buttons": int(m.get("buttons") or 0), "clickCount": int(m.get("clicks") or (1 if kind != "mouseMoved" else 0)),
                                                     "modifiers": int(m.get("mods") or 0)}, s)
        elif t == "wheel":
            e.conn.send("Input.dispatchMouseEvent", {"type": "mouseWheel", "x": float(m.get("x", 0)), "y": float(m.get("y", 0)),
                                                     "deltaX": float(m.get("dx", 0)), "deltaY": float(m.get("dy", 0)),
                                                     "modifiers": int(m.get("mods") or 0)}, s)
        elif t == "key":
            text = str(m.get("text") or "")
            ev = {"type": ("keyDown" if text else "rawKeyDown") if m.get("type") == "down" else "keyUp",
                  "key": str(m.get("key") or ""), "code": str(m.get("code") or ""),
                  "windowsVirtualKeyCode": int(m.get("keyCode") or 0), "modifiers": int(m.get("mods") or 0)}
            if text and m.get("type") == "down":
                ev["text"] = text
            if m.get("type") == "down" and commands(ev["key"], ev["modifiers"]):
                ev["commands"] = commands(ev["key"], ev["modifiers"])
            e.conn.send("Input.dispatchKeyEvent", ev, s)
        elif t == "insert":
            e.conn.send("Input.insertText", {"text": str(m.get("text") or "")}, s)
        elif t == "nav":
            e.call("Page.navigate", {"url": normalize(m.get("url"))}, s)
        elif t in ("back", "forward"):
            StreamDriver(v).history(-1 if t == "back" else 1)
        elif t == "reload":
            e.call("Page.reload", {}, s)
        elif t == "stop":
            e.call("Page.stopLoading", {}, s)
        elif t == "tab":
            hit = next((x for x in v.tabs if x.target == m.get("id")), None)
            if hit:
                if m.get("close"):
                    e.call("Target.closeTarget", {"targetId": hit.target})
                else:
                    v.active = hit
                    v.emulate(hit)
                    v.restream()
                    v.broadcast_state()
        elif t == "post":
            data = json.dumps(m.get("m") or {})
            e.conn.send("Runtime.evaluate", {"expression": f"window.dispatchEvent(new MessageEvent('message', {{data: {data}, source: window}}))"}, s)


def _native_clear(sub: Sub, pid: str) -> None:
    try:
        sub.order("clear", profile=pid)
        _pending_native_clear.discard(pid)
        sub.order("reload")
    except Refused:
        pass


def _same_origin(a: str, b: str) -> bool:
    pa, pb = urllib.parse.urlparse(a), urllib.parse.urlparse(normalize(b))
    return (pa.scheme, pa.netloc) == (pb.scheme, pb.netloc)


# ---- the polled stream, for the Mini App (no socket there) -----------------------------------------

def poll(sid: str, root: str, body: dict) -> dict:
    """POST chat/design-browser op=frame: the newest frame after `seq`, waiting up to 8 s for one."""
    v = view(sid, root)
    v.polled_at = time.time()
    if body.get("w"):
        v.resize(body.get("w"), body.get("h"), body.get("dpr"))
    if not v.casting:
        url = str(body.get("url") or "")
        v.tab(normalize(url) if url else "")
        v.restream()
    seq = int(body.get("seq") or 0)
    with v.frame_cv:
        if v.frame_seq <= seq:
            v.frame_cv.wait(8)
        frame, at = v.frame, v.frame_seq
    st = v.state()
    st.pop("t", None)
    return {**st, "seq": at, "frame": base64.b64encode(frame).decode() if frame and at > seq else ""}


def route(sid: str, root: str, body: dict) -> "tuple[dict, int]":
    """POST chat/design-browser: state, mode, clear, and the Mini App's frame/input."""
    op = str(body.get("op") or "state")
    v = view(sid, root)
    if op == "state":
        st = v.state()
        st.pop("t", None)
        return st, 200
    if op == "mode":
        v.set_mode(str(body.get("mode") or ""), "user")
        return {"mode": v.mode_now()}, 200
    if op == "clear":
        return {"text": clear(root, str(body.get("which") or v.mode_now()))}, 200
    if op == "frame":
        return poll(sid, root, body), 200
    if op == "input":
        sub = Sub(None, v)
        sub.closed = True
        sub.said_hello = True
        for m in (body.get("events") or [])[:50]:
            if isinstance(m, dict):
                handle(v, sub, m)
        return {"ok": True}, 200
    return {"error": "op is state, mode, clear, frame or input."}, 400


# ---- housekeeping ---------------------------------------------------------------------------------

def _reaper() -> None:
    while True:
        time.sleep(60)
        with _lock:
            engines = list(_engines.items())
        for root, e in engines:
            busy = any(v.subs or v.polled_at > time.time() - 60 for v in views_of(root))
            if e.alive() and not busy and time.time() - e.used > IDLE_S:
                e.stop()


threading.Thread(target=_reaper, daemon=True, name="design-browser-reaper").start()


def shutdown() -> None:
    with _lock:
        engines = list(_engines.values())
    for e in engines:
        e.stop()
