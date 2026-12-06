import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api } from "../../api";
import { isMac } from "../../lib/shortcuts";

// Phosphor-matched theme so the terminal reads as part of the HUD. Values are CSS
// var()/color-mix expressions; xterm's color parser can't read those (it silently
// falls back to stock colors), so resolveTheme() turns them into concrete rgb()
// via the browser before we hand the theme to xterm.
const THEME: Record<string, string> = {
  background: "var(--panel2)",
  foreground: "var(--txh)",
  cursor: "var(--acc)",
  cursorAccent: "var(--panel2)",
  selectionBackground: "color-mix(in srgb, var(--acc) 25%, transparent)",
  black: "#0b1414", red: "var(--err)", green: "var(--ok)", yellow: "var(--warn)",
  blue: "#7fb0e9", magenta: "var(--purple)", cyan: "var(--acc)", white: "var(--txh)",
  brightBlack: "var(--txl)", brightRed: "var(--err)", brightGreen: "var(--ok)",
  brightYellow: "var(--warn)", brightBlue: "#7fb0e9", brightMagenta: "var(--purple)",
  brightCyan: "#9fe9dd", brightWhite: "var(--txb)",
};

/* The font a desktop terminal here would use: a Nerd Font when this computer has one, for the
   glyphs a prompt draws (starship, powerlevel10k, eza's icons), then the HUD's mono. The DOM
   renderer falls back glyph by glyph, so a Symbols-only Nerd Font still fills the icons in. */
const FONT = `"JetBrainsMono Nerd Font", "JetBrainsMono NF", "JetBrains Mono", "Symbols Nerd Font Mono", "Symbols Nerd Font", ui-monospace, monospace`;

const MIN_COLS = 20, MIN_ROWS = 4;

// The socket's close codes (bridge/terminals.py).
const EXITED = 4001, UNREACHABLE = 4002, REFUSED = 4003, GONE = 4004;
/** Why a terminal pane ended for good: its shell exited, or there's no such terminal any more. */
export type TermEnd = "exited" | "gone";
type Link = { s: "open" } | { s: "retry" } | { s: "lost"; why: string } | { s: "refused"; why: string } | { s: "ended" };

/** Resolve CSS var()/color-mix()/hex expressions to concrete rgb() strings by
 *  letting the browser compute them on a throwaway element. */
function resolveTheme(spec: Record<string, string>): Record<string, string> {
  const probe = document.createElement("span");
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  document.body.appendChild(probe);
  const out: Record<string, string> = {};
  try {
    for (const [k, v] of Object.entries(spec)) {
      probe.style.color = "";
      probe.style.color = v;                       // invalid value → stays ""
      out[k] = probe.style.color ? getComputedStyle(probe).color : v;
    }
  } finally {
    probe.remove();
  }
  return out;
}

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* refused: the old way */ }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand("copy"); } catch { /* nothing more to try */ }
  ta.remove();
}

/** One interactive terminal: an xterm.js instance wired to a PTY over a websocket
 *  (bridge/term_stream.py), on this machine or with `node` a paired one's, relayed by
 *  this bridge. Client→server frames are binary with a 1-byte channel prefix (0x00 =
 *  keystrokes, 0x01 = resize JSON); server→client frames are the PTY's output, and on
 *  each connect what it printed so far between a "replay" and a "live" text frame, so a
 *  pane that mounts again (a tab brought back, a page reload, a dropped link) shows the
 *  screen it left. xterm answers the queries inside that replay as if they were new;
 *  what it says until "live" is dropped rather than typed into the shell.
 *
 *  The socket closing says why (its code): the shell exited or the terminal is gone
 *  (onEnded, for good), the machine refused, or the link dropped, which it tries again
 *  a few times, slower each time, then offers a button. */
export function XtermPane({ id, node = "", machine, active, focus = active, onEnded, preload, onPreloaded }: {
  id: string;
  /** The paired machine it runs on; "" for this one. */
  node?: string;
  /** What to call that machine when the link to it drops. */
  machine?: string;
  /** On screen: refit to the box (a hidden pane has no size). */
  active: boolean;
  /** Take the keyboard when it comes on screen (the pane you're in). */
  focus?: boolean;
  onEnded?: (why: TermEnd) => void;
  /** Typed into the PTY once, as soon as it is connected (transcript re-run). */
  preload?: string;
  onPreloaded?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const sendResizeRef = useRef<() => void>(() => {});
  const sendDataRef = useRef<(s: string) => void>(() => {});
  const retryRef = useRef<() => void>(() => {});
  const fitNowRef = useRef<() => void>(() => {});
  const endedRef = useRef(onEnded);
  endedRef.current = onEnded;
  const [link, setLink] = useState<Link>({ s: "open" });

  useEffect(() => {
    let dead = false;
    const enc = new TextEncoder();
    const mac = isMac();
    const term = new Terminal({
      fontFamily: FONT,
      // xterm paints to a canvas, so this one wants a NUMBER — read the live
      // base font size instead of a CSS token. ponytail: read at mount; a base
      // change lands on the next time the pane opens.
      fontSize: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--fs")) || 12,
      lineHeight: 1.15, cursorBlink: true, scrollback: 10000,
      theme: resolveTheme(THEME), allowProposedApi: true,
      // An OSC 8 link a program prints (ls --hyperlink, gcc, delta) opens like any link here.
      linkHandler: { activate: (_e, uri) => { if (/^https?:\/\//i.test(uri)) window.open(uri, "_blank", "noopener"); } },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    if (hostRef.current) term.open(hostRef.current);
    termRef.current = term;
    // A box squeezed past a usable terminal (the rail open over a narrow window) keeps the size it
    // had, clipped, rather than have the shell redraw everything at three columns and back.
    const fitNow = () => {
      try {
        const d = fit.proposeDimensions();
        if (d && d.cols >= MIN_COLS && d.rows >= MIN_ROWS) fit.fit();
      } catch { /* zero-size until visible */ }
    };
    fitNowRef.current = fitNow;
    fitNow();

    const sendCtl = (channel: number, bytes: Uint8Array) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const buf = new Uint8Array(bytes.length + 1);
      buf[0] = channel;
      buf.set(bytes, 1);
      ws.send(buf);
    };
    const sendResize = () =>
      sendCtl(0x01, enc.encode(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows })));
    sendResizeRef.current = sendResize;
    sendDataRef.current = (s: string) => sendCtl(0x00, enc.encode(s));

    // Between "replay" and "live": what xterm answers is to the replay, not to the shell.
    let muted = false;
    term.onData((d) => { if (!muted) sendCtl(0x00, enc.encode(d)); });
    // A mouse report in the old X10 encoding comes as bytes, not text.
    term.onBinary((d) => { if (!muted) sendCtl(0x00, Uint8Array.from(d, (ch) => ch.charCodeAt(0) & 0xff)); });
    term.onResize(() => sendResize());

    // Copy and paste as a desktop terminal on Linux and Windows does: Ctrl+Shift+C, and Ctrl+C
    // while text is selected (else it's the interrupt); Ctrl+Shift+V (Ctrl+V stays the shell's).
    // A Mac's ⌘C and ⌘V are the browser's own, which xterm already takes.
    term.attachCustomKeyEventHandler((e) => {
      if (mac || e.type !== "keydown" || !e.ctrlKey || e.altKey || e.metaKey) return true;
      if (e.code === "KeyC" && (e.shiftKey || term.hasSelection())) {
        e.preventDefault();
        const text = term.getSelection();
        if (text) void copyText(text);
        if (!e.shiftKey) term.clearSelection();
        return false;
      }
      if (e.code === "KeyV" && e.shiftKey) {
        e.preventDefault();
        const viaPage = () => { term.focus(); try { document.execCommand("paste"); } catch { /* not allowed here */ } };
        if (navigator.clipboard?.readText) navigator.clipboard.readText().then((t) => { if (t) term.paste(t); }, viaPage);
        else viaPage();
        return false;
      }
      return true;
    });

    let attempts = 0;
    let timer = 0;
    const connect = () => {
      if (dead) return;
      const ws = new WebSocket(api.termWsUrl(id, node));
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;
      ws.onopen = () => { attempts = 0; setLink({ s: "open" }); fitNow(); sendResize(); };
      ws.onmessage = (e) => {
        if (typeof e.data !== "string") { term.write(new Uint8Array(e.data as ArrayBuffer)); return; }
        let msg: { type?: string } | null = null;
        try { msg = JSON.parse(e.data) as { type?: string }; } catch { /* not ours */ }
        if (msg?.type === "replay") { muted = true; term.reset(); }
        else if (msg?.type === "live") term.write("", () => { muted = false; });
      };
      ws.onclose = (e) => {
        if (dead || wsRef.current !== ws) return;
        muted = false;
        if (e.code === EXITED || e.code === GONE) {
          setLink({ s: "ended" });
          endedRef.current?.(e.code === EXITED ? "exited" : "gone");
          return;
        }
        if (e.code === REFUSED) { setLink({ s: "refused", why: e.reason }); return; }
        // UNREACHABLE, or this bridge going away (a restart) or the network: again, slower each time.
        attempts += 1;
        if (attempts > 6) { setLink({ s: "lost", why: e.code === UNREACHABLE ? e.reason : "" }); return; }
        setLink({ s: "retry" });
        timer = window.setTimeout(connect, Math.min(4000, 300 * 2 ** (attempts - 1)));
      };
    };
    retryRef.current = () => { attempts = 0; setLink({ s: "retry" }); connect(); };
    connect();

    const ro = new ResizeObserver(fitNow);
    if (hostRef.current) ro.observe(hostRef.current);

    return () => {
      dead = true;
      window.clearTimeout(timer);
      ro.disconnect();
      try { wsRef.current?.close(1000); } catch { /* */ }
      term.dispose();
      termRef.current = null;
      wsRef.current = null;
    };
  }, [id, node]);

  // Re-run from the transcript: type the command in once the socket is up. The
  // PTY may still be spawning when the pane mounts, so poll briefly for OPEN.
  useEffect(() => {
    if (!preload) return;
    const tick = setInterval(() => {
      if (wsRef.current?.readyState !== WebSocket.OPEN) return;
      clearInterval(tick);
      sendDataRef.current(preload.endsWith("\n") ? preload : `${preload}\n`);
      onPreloaded?.();
    }, 120);
    return () => clearInterval(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preload]);

  // Hidden panes have zero size — refit when this one comes on screen, and say the
  // size again: another window showing the same terminal may have changed it.
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => {
      fitNowRef.current();
      sendResizeRef.current();
      if (focus) termRef.current?.focus();
    }, 30);
    return () => clearTimeout(t);
  }, [active, focus]);

  const where = machine || (node ? "that machine" : "the bridge");
  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <div ref={hostRef} style={{ width: "100%", height: "100%" }} />
      {link.s === "retry" && <span className="xt-note" role="status">Reconnecting…</span>}
      {(link.s === "lost" || link.s === "refused" || link.s === "ended") && (
        <div className="xt-over" role="status">
          <b>{link.s === "lost" ? `Lost the link to ${where}` : link.s === "refused" ? `${where[0].toUpperCase()}${where.slice(1)} won't open this terminal` : "This terminal ended"}</b>
          {(link.s === "lost" || link.s === "refused") && link.why ? <span>{link.why}</span> : null}
          {link.s === "lost" && <button type="button" className="ct-btn" onClick={() => retryRef.current()}>Try again</button>}
        </div>
      )}
    </div>
  );
}
