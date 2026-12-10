import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { X } from "lucide-react";
import { TOKEN } from "../api";

// A live page in the design view, in a real browser (bridge/design_browser.py,
// docs/superpowers/specs/design-browser.md). Two engines behind one stage:
//   stream  Chromium on the bridge's machine. Its screencast frames arrive on /local/ws/browser
//           and are drawn on a canvas; pointer, wheel, keys and paste go back on the same socket.
//   native  The desktop app's own web view, laid over this stage (Mystical.app, Mystical.exe, the
//           Linux window). The page talks to the shell through webkit.messageHandlers.mysticalView
//           and hears back on window.__mysticalView. The bridge's orders for it (an agent's eval,
//           snapshot, navigate...) come in on the socket and are passed to the shell here.
// The design tools script (lib/designframe SCRIPT) runs in the page in both: what it posts comes
// back through onMessage, and post() sends it what the iframe used to get by postMessage.
//
// shortcut: IME composition isn't forwarded to the streamed page (text arrives as typed keys or
// a paste), nor is copying out of it, file choosers, or the page's own cursor shape.

export type BrowserMode = "stream" | "native";
export interface BrowserState {
  mode: BrowserMode;
  default: BrowserMode;
  url: string;
  title: string;
  loading: boolean;
  tabs: { id: string; url: string; title: string; active: boolean }[];
  /** This window can show the native view (it's a desktop app with the view support). */
  nativeHere: boolean;
  /** The native view is up over the stage. */
  nativeShown: boolean;
  connected: boolean;
}
export interface BrowserHandle {
  post: (m: Record<string, unknown>) => void;
  rect: () => DOMRect | null;
  nav: (url: string) => void;
  back: () => void;
  forward: () => void;
  reload: () => void;
  setMode: (m: BrowserMode) => void;
  clear: (which: "stream" | "native" | "both") => void;
  /** Hide a native view for a moment, while something is drawn where it sits. */
  cover: (on: boolean) => void;
}

type Shell = { postMessage: (m: unknown) => unknown };
const shell = (): Shell | null => {
  const w = window as Window & { webkit?: { messageHandlers?: Record<string, Shell> } };
  return w.webkit?.messageHandlers?.mysticalView ?? null;
};

// One receiver for the shell's answers and events, shared by every stage on the page.
type Waiter = { ok: (v: unknown) => void; bad: (e: Error) => void };
const waiting = new Map<string, Waiter>();
const listeners = new Map<string, (ev: Record<string, unknown>) => void>();
let seq = 0;
const install = () => {
  const w = window as Window & { __mysticalView?: (m: Record<string, unknown>) => void };
  if (w.__mysticalView) return;
  w.__mysticalView = (raw) => {
    const m = typeof raw === "string" ? JSON.parse(raw) as Record<string, unknown> : raw;
    if (m.id != null && waiting.has(String(m.id))) {
      const wt = waiting.get(String(m.id))!;
      waiting.delete(String(m.id));
      if (m.error) wt.bad(new Error(String(m.error))); else wt.ok(m.result);
      return;
    }
    if (m.view) listeners.get(String(m.view))?.(m);
  };
};
const ask = <T,>(op: string, body: Record<string, unknown> = {}): Promise<T> => {
  const sh = shell();
  if (!sh) return Promise.reject(new Error("This window has no native view."));
  install();
  const id = `v${++seq}`;
  return new Promise<T>((ok, bad) => {
    waiting.set(id, { ok: ok as (v: unknown) => void, bad });
    window.setTimeout(() => { if (waiting.delete(id)) bad(new Error(`The app didn't answer ${op}.`)); }, 30000);
    try { sh.postMessage({ op, id, ...body }); } catch (e) { waiting.delete(id); bad(e instanceof Error ? e : new Error(String(e))); }
  });
};

const MODS = (e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) =>
  (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);

export const BrowserStage = forwardRef<BrowserHandle, {
  session: string;
  /** Where the page should be: it goes there when the view is on another site. */
  url: string;
  /** The design tools, run in the page. */
  script: string;
  onMessage: (m: Record<string, unknown>) => void;
  onState?: (s: BrowserState) => void;
  onError?: (e: string) => void;
  /** A change here sends the page to `url` even on the same site (the address bar's Go). */
  go?: number;
}>(function BrowserStage({ session, url, script, onMessage, onState, onError, go = 0 }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sock = useRef<WebSocket | null>(null);
  const setup = useRef<{ helper: string; profile: string } | null>(null);
  const shown = useRef(false);
  const covered = useRef(false);
  const want = useRef<BrowserMode>("stream");
  const latest = useRef({ onMessage, onState, onError, url, script });
  latest.current = { onMessage, onState, onError, url, script };
  const nativeHere = !!shell();
  const [st, setSt] = useState<BrowserState>({ mode: "stream", default: "stream", url: "", title: "", loading: false, tabs: [], nativeHere, nativeShown: false, connected: false });
  const stRef = useRef(st);
  const update = useCallback((p: Partial<BrowserState>) => {
    stRef.current = { ...stRef.current, ...p };
    setSt(stRef.current);
    latest.current.onState?.(stRef.current);
  }, []);
  const send = (m: Record<string, unknown>) => { const s = sock.current; if (s && s.readyState === WebSocket.OPEN) s.send(JSON.stringify(m)); };
  const size = () => {
    const r = box.current?.getBoundingClientRect();
    return { w: Math.round(r?.width || 1280), h: Math.round(r?.height || 800), dpr: Math.min(window.devicePixelRatio || 1, 2) };
  };
  // A native view is drawn over the whole window, so it is told only the part of the stage a
  // user can see: clipped by every scrolling or clipping ancestor and the window, and null when
  // the stage is hidden (a tab in the background, display: none) or clipped away.
  const place = (): { x: number; y: number; w: number; h: number } | null => {
    const el = box.current;
    if (!el || !el.isConnected) return null;
    const vis = (el as HTMLElement & { checkVisibility?: (o?: Record<string, boolean>) => boolean }).checkVisibility;
    if (vis && !vis.call(el, { visibilityProperty: true, opacityProperty: true })) return null;
    const r = el.getBoundingClientRect();
    let [l, t, rr, b] = [r.left, r.top, r.right, r.bottom];
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX === "visible" && cs.overflowY === "visible" && cs.clipPath === "none" && cs.contain.indexOf("paint") < 0) continue;
      const q = p.getBoundingClientRect();
      l = Math.max(l, q.left); t = Math.max(t, q.top); rr = Math.min(rr, q.right); b = Math.min(b, q.bottom);
    }
    l = Math.max(l, 0); t = Math.max(t, 0); rr = Math.min(rr, window.innerWidth); b = Math.min(b, window.innerHeight);
    return rr - l >= 2 && b - t >= 2 ? { x: l, y: t, w: rr - l, h: b - t } : null;
  };
  const seen = useRef(true);

  // ---- native view ------------------------------------------------------------------------
  // The design tools need the document, which a script injected at document start runs before.
  const pageScript = () => `window.__mysticalProxied=1;\n${setup.current?.helper ?? ""}\n(function(){var run=function(){\n${latest.current.script}\n};if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",run,{once:true});else run();})();`;
  const attach = useCallback(async () => {
    if (shown.current || !setup.current || !shell()) return;
    shown.current = true;
    try {
      const r = place();
      seen.current = !!r;
      await ask("attach", { view: session, profile: setup.current.profile, url: stRef.current.url || latest.current.url, rect: r ?? { x: 0, y: 0, w: 1, h: 1 }, script: pageScript() });
      if (covered.current || !r) await ask("visible", { view: session, on: false });
      send({ t: "attached", on: true });
      update({ nativeShown: true });
    } catch (e) {
      shown.current = false;
      latest.current.onError?.(e instanceof Error ? e.message : "The native view didn't open.");
    }
  }, [session, update]);
  const detach = useCallback(() => {
    if (!shown.current) return;
    shown.current = false;
    void ask("detach", { view: session }).catch(() => undefined);
    send({ t: "attached", on: false });
    update({ nativeShown: false });
  }, [session, update]);

  useEffect(() => {
    if (!nativeHere) return;
    install();
    listeners.set(session, (ev) => {
      if (ev.ev === "state") {
        send({ t: "native_state", url: ev.url, title: ev.title, canBack: ev.canBack, canForward: ev.canForward, loading: ev.loading });
        update({ url: String(ev.url ?? ""), title: String(ev.title ?? ""), loading: !!ev.loading });
      } else if (ev.ev === "frame") {
        let m = ev.m as unknown;
        try { if (typeof m === "string") m = JSON.parse(m); if (typeof m === "string") m = JSON.parse(m); } catch { return; }
        if (m && typeof m === "object") latest.current.onMessage(m as Record<string, unknown>);
      }
    });
    return () => { listeners.delete(session); };
  }, [nativeHere, session, update]);

  // Keep the native view on the stage as the layout moves.
  useEffect(() => {
    if (!st.nativeShown) return;
    let last = "";
    let raf = 0;
    const tick = () => {
      const r = place();
      if (!r) {
        if (seen.current) { seen.current = false; void ask("visible", { view: session, on: false }).catch(() => undefined); }
      } else {
        const k = `${r.x},${r.y},${r.w},${r.h}`;
        if (k !== last) { last = k; void ask("rect", { view: session, rect: r }).catch(() => undefined); }
        if (!seen.current) { seen.current = true; if (!covered.current) void ask("visible", { view: session, on: true }).catch(() => undefined); }
      }
      raf = window.setTimeout(tick, 120) as unknown as number;
    };
    tick();
    return () => window.clearTimeout(raf);
  }, [st.nativeShown, session]);

  // ---- the socket ---------------------------------------------------------------------------
  useEffect(() => {
    let dead = false;
    let retry = 0;
    let timer = 0;
    const open = () => {
      const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/local/ws/browser?session=${encodeURIComponent(session)}&token=${encodeURIComponent(TOKEN)}`);
      ws.binaryType = "arraybuffer";
      sock.current = ws;
      ws.onopen = () => { retry = 0; update({ connected: true }); };
      ws.onclose = () => {
        if (sock.current === ws) sock.current = null;
        update({ connected: false });
        if (shown.current) { shown.current = false; void ask("detach", { view: session }).catch(() => undefined); update({ nativeShown: false }); }
        if (!dead) timer = window.setTimeout(open, Math.min(500 * 2 ** retry++, 8000));
      };
      ws.onmessage = async (e) => {
        if (e.data instanceof ArrayBuffer) {
          const c = canvas.current;
          if (!c || stRef.current.nativeShown) return;
          try {
            const img = await createImageBitmap(new Blob([e.data], { type: "image/jpeg" }));
            const { w, h, dpr } = size();
            if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
            c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
            img.close();
          } catch { /* a frame that won't decode: the next one will */ }
          return;
        }
        const m = JSON.parse(String(e.data)) as Record<string, unknown>;
        if (m.t === "setup") {
          setup.current = { helper: String(m.helper ?? ""), profile: String(m.profile ?? "") };
          let ops: string[] = [];
          let engine = "";
          if (shell()) {
            try { const h = await ask<{ ops?: string[]; engine?: string }>("hello"); ops = h?.ops ?? []; engine = h?.engine ?? ""; } catch { /* an app without the view */ }
          }
          ws.send(JSON.stringify({ t: "hello", native: ops.includes("attach"), ops, engine, script: latest.current.script, url: latest.current.url, keep: true, ...size() }));
        } else if (m.t === "state") {
          const mode = (m.mode === "native" ? "native" : "stream") as BrowserMode;
          want.current = mode;
          const native = mode === "native" && !!shell();
          if (native) void attach(); else detach();
          const patch: Partial<BrowserState> = { mode, default: (m.default === "native" ? "native" : "stream") as BrowserMode, tabs: (m.tabs as BrowserState["tabs"]) ?? [] };
          if (!native) Object.assign(patch, { url: String(m.url ?? ""), title: String(m.title ?? ""), loading: !!m.loading });
          update(patch);
        } else if (m.t === "frame") {
          latest.current.onMessage(m.m as Record<string, unknown>);
        } else if (m.t === "order") {
          const { id, op, t: _t, ...rest } = m;
          const body = op === "clear" ? rest : { view: session, ...rest };
          ask(String(op), body).then((result) => ws.send(JSON.stringify({ t: "result", id, result })),
            (err) => ws.send(JSON.stringify({ t: "result", id, error: err instanceof Error ? err.message : String(err) })));
        } else if (m.t === "error") {
          latest.current.onError?.(String(m.error ?? ""));
        }
      };
    };
    open();
    return () => {
      dead = true;
      window.clearTimeout(timer);
      sock.current?.close();
      sock.current = null;
      if (shown.current) { shown.current = false; void ask("detach", { view: session }).catch(() => undefined); }
    };
  }, [session, attach, detach, update]);

  // The board's page changed, or Go was pressed: send the page there.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!url) return;
    if (shown.current) void ask("navigate", { view: session, url }).catch((e) => latest.current.onError?.(e instanceof Error ? e.message : String(e)));
    else send({ t: "nav", url });
  }, [url, go, session]);

  // The stage's size is the page's viewport.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => send({ t: "resize", ...size() }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useImperativeHandle(ref, () => ({
    post: (m) => {
      if (shown.current) {
        const data = JSON.stringify({ mystical: 1, ...m });
        void ask("eval", { view: session, js: `(window.dispatchEvent(new MessageEvent("message", {data: ${data}, source: window})), "")` }).catch(() => undefined);
      } else send({ t: "post", m: { mystical: 1, ...m } });
    },
    rect: () => box.current?.getBoundingClientRect() ?? null,
    nav: (to) => { if (shown.current) void ask("navigate", { view: session, url: to }); else send({ t: "nav", url: to }); },
    back: () => { if (shown.current) void ask("back", { view: session }); else send({ t: "back" }); },
    forward: () => { if (shown.current) void ask("forward", { view: session }); else send({ t: "forward" }); },
    reload: () => { if (shown.current) void ask("reload", { view: session }); else send({ t: "reload" }); },
    setMode: (m) => send({ t: "mode", mode: m }),
    clear: (which) => send({ t: "clear", which }),
    cover: (on) => {
      covered.current = on;
      if (shown.current) void ask("visible", { view: session, on: !on && seen.current }).catch(() => undefined);
    },
  }), [session]);

  // ---- input into the streamed page -----------------------------------------------------------
  const moving = useRef<Record<string, unknown> | null>(null);
  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
      send({ t: "wheel", ...at(e), dx: e.deltaX * k, dy: e.deltaY * k, mods: MODS(e) });
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
  }, []);

  const streaming = !st.nativeShown;
  return (
    <div className="bs" data-mode={st.mode}>
      {st.tabs.length > 1 && streaming ? (
        <div className="bs-tabs" role="tablist" aria-label="Tabs">
          {st.tabs.map((t) => (
            <span key={t.id} className="bs-tab" data-on={t.active || undefined}>
              <button type="button" role="tab" aria-selected={t.active} title={t.url} onClick={() => send({ t: "tab", id: t.id })}>{t.title || t.url || "New tab"}</button>
              <button type="button" className="bs-x" aria-label={`Close ${t.title || "tab"}`} onClick={() => send({ t: "tab", id: t.id, close: true })}><X size={11} aria-hidden /></button>
            </span>
          ))}
        </div>
      ) : null}
      <div className="bs-box" ref={box}>
        {streaming ? (
          <canvas
            ref={canvas}
            className="bs-canvas"
            tabIndex={0}
            aria-label={st.title ? `Page: ${st.title}` : "The page"}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => { e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); send({ t: "mouse", type: "down", ...at(e), button: e.button, buttons: e.buttons, clicks: e.detail || 1, mods: MODS(e) }); }}
            onPointerUp={(e) => send({ t: "mouse", type: "up", ...at(e), button: e.button, buttons: e.buttons, clicks: e.detail || 1, mods: MODS(e) })}
            onPointerMove={(e) => {
              const first = !moving.current;
              moving.current = { t: "mouse", type: "move", ...at(e), buttons: e.buttons, mods: MODS(e) };
              if (first) requestAnimationFrame(() => { if (moving.current) send(moving.current); moving.current = null; });
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && (e.key === "v" || e.key === "V")) return;   // the paste event brings the text
              e.preventDefault();
              const text = e.key === "Enter" ? "\r" : e.key.length === 1 && !e.ctrlKey && !e.metaKey ? e.key : "";
              send({ t: "key", type: "down", key: e.key, code: e.code, keyCode: e.keyCode, text, mods: MODS(e) });
            }}
            onKeyUp={(e) => { e.preventDefault(); send({ t: "key", type: "up", key: e.key, code: e.code, keyCode: e.keyCode, mods: MODS(e) }); }}
            onPaste={(e) => { e.preventDefault(); const text = e.clipboardData.getData("text/plain"); if (text) send({ t: "insert", text }); }}
          />
        ) : <div className="bs-native" aria-hidden />}
        {!st.connected ? <div className="bs-note">Connecting to the browser…</div> : null}
      </div>
    </div>
  );
});
