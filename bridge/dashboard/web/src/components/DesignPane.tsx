import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AppWindow, ArrowLeft, ArrowRight, Columns2, Trash2, Maximize2, RotateCw, Eraser, MessageSquare, Monitor, MousePointer2, Pencil, Smartphone, SlidersHorizontal, SquareArrowOutUpRight, Tablet, X } from "lucide-react";
import { openItemTab } from "../lib/itemtabs";
import { openSession } from "../lib/devicerun";
import {
  ASPECTS, SCRIPT, commentsMessage, critiqueMessage, frameDoc, remixMessage,
  type CriticProblem, type DesignBoard, type DesignComment,
} from "../lib/designframe";
import { machineName } from "../lib/agents";
import { boardMachine } from "../lib/machine";
import { designCall, uploadImage, useRefSession } from "../lib/readapi";
import { useQuery } from "@tanstack/react-query";
import { main, reread, type DesignCritique, type DesignRead } from "../lib/queries";
import { DesignSystem } from "./DesignSystem";
import { BrowserStage, type BrowserHandle, type BrowserState } from "./BrowserStage";

// The right half of the design-chat view (bridge/design_board.py): the page in its sandboxed frame
// (lib/designframe), the tools for pointing at it, and what you've said so far. It polls, so an
// agent's edits to the file appear on their own. Same file in both apps; each shell supplies
// onSend, and the chat beside it (dashboard) or behind it (phone).

type Tool = "cursor" | "comment" | "draw" | "tweak";
type Side = "comments" | "tweak" | "remix" | "critique" | "refs";
type Picked = { selector: string; about: string; styles: Record<string, string>; rect?: number[] };
type Editing = { comment: DesignComment; left: number; top: number; fresh: boolean };
type Critique = DesignCritique;
type Reference = { id: string; name: string; note?: string; url?: string; path?: string; style?: Record<string, unknown> };

const WIDTHS = { desktop: 0, tablet: 820, phone: 390 };
const TWEAKS: { prop: string; label: string; css: string; color?: boolean }[] = [
  { prop: "fontSize", label: "Size", css: "font-size" }, { prop: "fontWeight", label: "Weight", css: "font-weight" },
  { prop: "lineHeight", label: "Line height", css: "line-height" }, { prop: "letterSpacing", label: "Tracking", css: "letter-spacing" },
  { prop: "color", label: "Text", css: "color", color: true }, { prop: "backgroundColor", label: "Fill", css: "background-color", color: true },
  { prop: "padding", label: "Padding", css: "padding" }, { prop: "margin", label: "Margin", css: "margin" },
  { prop: "borderRadius", label: "Radius", css: "border-radius" }, { prop: "gap", label: "Gap", css: "gap" },
];
const toHex = (c: string) => {
  const m = c.match(/[\d.]+/g);
  if (!m || m.length < 3) return /^#[0-9a-f]{6}$/i.test(c) ? c : "#000000";
  return `#${m.slice(0, 3).map((v) => Math.round(+v).toString(16).padStart(2, "0")).join("")}`;
};
const newId = () => `c${Date.now()}${Math.floor(Math.random() * 1000)}`;

export function DesignPane({ board: boardId, onClose, onSend, chrome, inTab }: {
  board: string;
  onClose: () => void;
  /** In a Main-area tab of its own (ItemPanes): Close closes the tab, and there's no "open in a tab". */
  inTab?: boolean;
  /** Hand a message to the agent. Steers a running turn where the surface can. */
  onSend: (text: string) => Promise<string | void> | string | void;
  /** Anything the shell needs in the toolbar, like a window's own controls. */
  chrome?: ReactNode;
}) {
  const session = useRefSession();
  const [meta, setMeta] = useState<DesignBoard | null>(null);
  const [page, setPage] = useState("");
  const [html, setHtml] = useState<string | null>(null);
  const [hash, setHash] = useState("");
  const [version, setVersion] = useState(0);
  const [versions, setVersions] = useState<number[]>([]);
  const [comments, setComments] = useState<DesignComment[]>([]);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  const [tool, setTool] = useState<Tool>("cursor");
  const [width, setWidth] = useState<keyof typeof WIDTHS>("desktop");
  const [theme, setTheme] = useState("");
  const [side, setSide] = useState<Side | null>("comments");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [note, setNote] = useState("");
  const [said, setSaid] = useState("");
  const [picked, setPicked] = useState<Picked & { x: number; y: number } | null>(null);
  const [vars, setVars] = useState<Record<string, string>>({});
  const [compareTo, setCompareTo] = useState<number | null>(null);
  const [before, setBefore] = useState<string | null>(null);
  const [split, setSplit] = useState(50);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [remixNote, setRemixNote] = useState("");
  const [critique, setCritique] = useState<Critique | null>(null);
  const [refs, setRefs] = useState<Reference[]>([]);
  const [refUrl, setRefUrl] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  const beforeFrame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const scrollAt = useRef({ x: 0, y: 0 });
  const have = useRef("");
  const answered = useRef(0);
  const [silent, setSilent] = useState(false);
  // A page at an address: where the proxy shows it, what's in the bar, and which screen it's on.
  const [live, setLive] = useState<string | null>(null);
  const [src, setSrc] = useState("");
  const [bar, setBar] = useState("");
  const [screen, setScreen] = useState("");
  const [reload, setReload] = useState(0);
  // A phone can't reach this machine's loopback, where those are served.
  const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  // A page at an address opens in the design browser (BrowserStage, bridge/design_browser.py): a real
  // browser on the page's own origin. The proxy (`legacy`) is only for a machine with no Chromium.
  const liveRef = useRef<BrowserHandle>(null);
  const [bst, setBst] = useState<BrowserState | null>(null);
  const [legacy, setLegacy] = useState(false);
  const [sure, setSure] = useState(false);
  // On another machine (lib/machine): its files come through the node proxy, but an address there is that
  // machine's own (its localhost isn't ours), so it never opens in a browser here.
  const node = boardMachine(session, boardId);
  const far = node ? machineName(node) : "";
  const useBrowser = !!live && !legacy && !!session && !far;
  const barFocused = useRef(false);

  const tell = useCallback((text: string) => {
    setSaid(text);
    window.setTimeout(() => setSaid((s) => (s === text ? "" : s)), 4000);
  }, []);
  const call = useCallback(<T,>(path: string, body: Record<string, unknown> = {}) => designCall<T>(session ?? "", path, { board: boardId, ...body }), [session, boardId]);
  // A site whose sign-in or security won't work in a frame opens in a real window (bridge/site_browser.py).
  const inBrowser = () => { if (live) call("browser", { op: "open", url: live }).then(() => tell("Opened in the Mystical browser."), (e) => tell(e instanceof Error ? e.message : "Couldn't open it.")); };
  const browserBtn = <button type="button" className="dg-btn" onClick={inBrowser}><AppWindow size={14} aria-hidden />Open in Mystical browser</button>;

  // ---- the board, kept current ---------------------------------------------------------
  // lib/queries main.designBoard: every 1.5 s, sending the hash of the page it holds (`have`), so
  // the page itself comes back only when it changed. Each answer lands once (meta.take).
  const pageNow = useRef(page);
  pageNow.current = page;
  const boardQ = useQuery({
    ...main.designBoard({ session_id: session ?? "", board: boardId, page: page || undefined }),
    enabled: !!session, staleTime: 0, gcTime: 0,
    meta: {
      extra: () => ({ have: have.current }),
      take: (r: DesignRead) => {
        if (pageNow.current !== page) return;   // an answer for the page just left
        setError("");
        setMeta({ id: r.id, title: r.title, pages: r.pages, updated: r.updated });
        setComments(r.comments);
        setMissing(!!r.missing);
        if (r.page && !page) setPage(r.page);
        setLive(r.url ?? null);
        if (r.url) { setVersions([]); setVersion(0); setHtml(null); }
        if (r.versions) setVersions(r.versions);
        if (r.version) setVersion(r.version);
        if (r.html !== undefined && r.hash) { have.current = r.hash; setHash(r.hash); setHtml(r.html); }
      },
    },
  });
  useEffect(() => {
    if (boardQ.error) setError(boardQ.error.message || "Couldn't read the board.");
  }, [boardQ.error]);

  const doc = useMemo(() => (html === null ? "" : frameDoc(html)), [html]);
  useEffect(() => {
    if (!live || !local || !session || !legacy || far) { setSrc(""); if (live) setBar((b) => b || live); return; }
    setBar(live);
    call<{ src: string }>("design-live", { page, script: SCRIPT }).then((r) => setSrc(r.src), (e) => setError(e instanceof Error ? e.message : "Couldn't open it."));
  }, [live, page, local, session, call, legacy, far]);
  const go = (typed: string) => {
    if (!typed.trim()) return;
    call<{ board: string; page: string }>("design-url", { url: typed, board: boardId, name: live && page ? page : undefined })
      .then((r) => {
        if (r.page !== page) goTo(r.page);
        if (useBrowser) {
          const t = typed.trim();
          liveRef.current?.nav(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `${/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(t) ? "http" : "https"}://${t}`);
          return;
        }
        setLive(null);       // reopens through the effect, at the new address
        setReload((n) => n + 1);
      }, (e) => tell(e instanceof Error ? e.message : "Couldn't open it."));
  };
  const beforeDoc = useMemo(() => (before === null ? "" : frameDoc(before)), [before]);

  // ---- talking to the frame -------------------------------------------------------------
  const post = (m: Record<string, unknown>, to?: HTMLIFrameElement | null) => {
    if (to === undefined && useBrowser) { liveRef.current?.post(m); return; }
    (to === undefined ? frame.current : to)?.contentWindow?.postMessage({ mystical: 1, ...m }, "*");
  };
  /** Where the page is drawn, whichever way it's shown. */
  const stageBox = () => (useBrowser ? liveRef.current?.rect() : frame.current?.getBoundingClientRect()) ?? undefined;
  // On a real app a comment belongs to the screen it was made on, and shows there.
  const mine = useMemo(() => comments.filter((c) => c.page === page), [comments, page]);
  const shown = useMemo(() => (live ? mine.filter((c) => !c.path || c.path === screen) : mine), [mine, live, screen]);
  const sendMarks = useCallback(() => {
    const numbers = new Map(mine.filter((c) => c.kind !== "tweak").map((c, i) => [c.id, i + 1]));
    const marks = shown.filter((c) => c.kind !== "tweak").map((c) => ({ id: c.id, n: numbers.get(c.id), x: c.x, y: c.y, points: c.points, sent: c.status === "sent" }));
    const tweaks = shown.filter((c) => c.kind === "tweak" && c.status !== "sent")
      .flatMap((c) => (c.changes ?? []).map((ch) => ({ selector: c.selector, prop: ch.prop, to: ch.to })));
    post({ t: "marks", marks, tweaks });
  }, [mine, shown]);
  useEffect(sendMarks, [sendMarks]);
  useEffect(() => { post({ t: "tool", tool }); }, [tool]);
  useEffect(() => { post({ t: "theme", v: theme }); post({ t: "theme", v: theme }, beforeFrame.current); }, [theme]);

  const saveComment = useCallback(async (c: DesignComment) => {
    const r = await call<{ comments: DesignComment[] }>("design-comments", { put: c });
    setComments(r.comments);
  }, [call]);

  const openEditor = useCallback((comment: DesignComment, cx: number, cy: number, fresh: boolean) => {
    const box = stageBox();
    const scale = box && frame.current && !useBrowser ? box.width / (frame.current.offsetWidth || box.width) : 1;
    const left = Math.max(8, Math.min((box?.left ?? 0) + cx * scale + 10, window.innerWidth - 300));
    const top = Math.max(8, Math.min((box?.top ?? 0) + cy * scale + 10, window.innerHeight - 190));
    setEditing({ comment, left, top, fresh });
  }, [useBrowser]);
  // A native view sits above everything the page draws: step it aside while the editor is up.
  useEffect(() => { if (bst?.nativeShown) liveRef.current?.cover(!!editing); }, [editing, bst?.nativeShown]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const m = e.data as Record<string, unknown> & { el?: Picked };
      if (!m || m.mystical !== 1) return;
      if (e.source === beforeFrame.current?.contentWindow) {
        if (m.t === "ready") { post({ t: "theme", v: theme }, beforeFrame.current); post({ t: "scroll", ...scrollAt.current }, beforeFrame.current); }
        return;
      }
      if (e.source !== frame.current?.contentWindow) return;
      fromPage.current(m);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  });
  // What the design tools in the page say, from the frame or from the design browser.
  const fromPage = useRef<(m: Record<string, unknown> & { el?: Picked }) => void>(() => undefined);
  fromPage.current = (m) => {
    {
      answered.current = Date.now();
      setSilent(false);
      if (m.t === "location") {
        setScreen(String(m.path ?? ""));
        if (live && !useBrowser) { try { setBar(new URL(String(m.path ?? ""), live).href); } catch { /* as it was */ } }
      } else if (m.t === "ready") {
        if (m.path) setScreen(String(m.path));
        setVars((m.vars as Record<string, string>) ?? {});
        post({ t: "tool", tool });
        post({ t: "theme", v: theme });
        post({ t: "scroll", ...scrollAt.current });
        sendMarks();
      } else if (m.t === "scrolled") {
        scrollAt.current = { x: Number(m.x) || 0, y: Number(m.y) || 0 };
        post({ t: "scroll", ...scrollAt.current }, beforeFrame.current);
      } else if (m.t === "pick" && m.el) {
        openEditor({ id: newId(), kind: "comment", page, path: live ? screen : "", text: "", x: Number(m.x), y: Number(m.y), status: "open", selector: String(m.el.selector), about: String(m.el.about), styles: m.el.styles }, Number(m.cx), Number(m.cy), true);
      } else if (m.t === "stroke" && m.el) {
        const comment: DesignComment = { id: newId(), kind: "draw", page, path: live ? screen : "", text: "", x: Number(m.x), y: Number(m.y), status: "open", selector: String(m.el.selector), about: String(m.el.about), points: m.points as number[][] };
        // A drawing stands by itself: it's kept now, and its words are optional.
        void saveComment(comment);
        openEditor(comment, Number(m.cx), Number(m.cy), false);
      } else if (m.t === "mark") {
        const c = comments.find((x) => x.id === m.id);
        if (c) openEditor(c, Number(m.cx), Number(m.cy), false);
      } else if (m.t === "select" && m.el) {
        setPicked({ selector: String(m.el.selector), about: String(m.el.about), styles: m.el.styles, x: Number(m.x), y: Number(m.y) });
        setSide("tweak");
      } else if (m.t === "link") {
        const href = String(m.href ?? "");
        const hit = meta?.pages.find((p) => p.name === href || p.file.endsWith(href.replace(/^\.\//, "")));
        if (hit) goTo(hit.name); else tell(`That link goes to ${href.slice(0, 60)}, which isn't a page on this board.`);
      }
    }
  };

  // A page that left for somewhere else stops answering.
  const loaded = () => {
    const at = Date.now();
    window.setTimeout(() => { if (answered.current < at) setSilent(true); }, 2500);
  };

  const goTo = (name: string) => {
    have.current = "";
    scrollAt.current = { x: 0, y: 0 };
    setHtml(null);
    setCompareTo(null);
    setPicked(null);
    setPage(name);
  };

  const finishEdit = async (text: string) => {
    if (!editing) return;
    const { comment, fresh } = editing;
    setEditing(null);
    if (fresh && !text.trim()) return;       // a click with no words is nothing; a drawing is kept already
    // Changing what you said makes it news again.
    await saveComment({ ...comment, text, status: comment.status === "sent" && text !== comment.text ? "open" : comment.status });
  };
  const dropComment = async (id: string) => {
    setEditing(null);
    const r = await call<{ comments: DesignComment[] }>("design-comments", { drop: id });
    setComments(r.comments);
  };

  // ---- saying it to the agent -----------------------------------------------------------
  const open = comments.filter((c) => c.status !== "sent");
  const send = async (text: string, ids: string[] = []) => {
    const out = await onSend(text);
    if (ids.length) {
      const r = await call<{ comments: DesignComment[] }>("design-comments", { sent: ids });
      setComments(r.comments);
    }
    tell(typeof out === "string" ? out : "Sent to the agent");
  };
  const sendComments = () => {
    if (!meta || !open.length) return;
    void send(commentsMessage(meta, comments, note), open.map((c) => c.id));
    setNote("");
  };

  // ---- tweak ----------------------------------------------------------------------------
  const tweak = (selector: string, about: string, css: string, from: string, to: string) => {
    post({ t: "style", selector, prop: css, value: to });
    const cur = comments.find((c) => c.kind === "tweak" && c.selector === selector && c.page === page && c.status !== "sent");
    const others = (cur?.changes ?? []).filter((ch) => ch.prop !== css);
    const first = (cur?.changes ?? []).find((ch) => ch.prop === css)?.from ?? from;
    void saveComment({
      id: cur?.id ?? newId(), kind: "tweak", page, text: cur?.text ?? "", x: picked?.x ?? 0, y: picked?.y ?? 0, status: "open",
      selector, about, path: live ? screen : "", changes: [...others, { prop: css, from: first, to }],
    });
  };

  // ---- before and after -----------------------------------------------------------------
  useEffect(() => {
    if (compareTo === null) { setBefore(null); return; }
    call<{ html: string }>("design-version", { page, version: compareTo }).then((r) => setBefore(r.html), () => setBefore(null));
  }, [compareTo, page, call]);

  // ---- critic and references ------------------------------------------------------------
  const askCritic = (fresh: boolean) => {
    call<Critique>("design-critique", { page, fresh }).then(setCritique, (e) => setCritique({ state: "failed", error: e instanceof Error ? e.message : "It failed." }));
  };
  // While it runs, its state every 3 s (lib/queries main.designCritique).
  const criticQ = useQuery({
    ...main.designCritique({ session_id: session ?? "", board: boardId, page, fresh: false }),
    enabled: !!session && critique?.state === "running", staleTime: 0, gcTime: 0,
    meta: { take: (c: Critique) => setCritique(c) },
  });
  useEffect(() => {
    if (criticQ.error) setCritique({ state: "failed", error: criticQ.error.message || "It failed." });
  }, [criticQ.error]);
  useEffect(() => {
    if (side !== "refs" || !session) return;
    call<{ references: Reference[] }>("design-references").then((r) => setRefs(r.references), () => undefined);
  }, [side, session, call]);
  const addRef = async (body: Record<string, unknown>) => {
    tell("Reading it…");
    try {
      const r = await call<{ references: Reference[] }>("design-reference", body);
      setRefs(r.references);
      setRefUrl("");
      tell("Kept as a reference");
    } catch (e) { tell(e instanceof Error ? e.message : "Couldn't read it."); }
  };
  const addRefImage = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      void uploadImage(session ?? "", String(reader.result)).then((path) => addRef({ image: path }), (e) => tell(e instanceof Error ? e.message : "Couldn't keep it."));
    };
    reader.readAsDataURL(file);
  };

  const current = meta?.pages.find((p) => p.name === page);
  const tools: { id: Tool; label: string; icon: ReactNode }[] = [
    { id: "cursor", label: "Use the page", icon: <MousePointer2 size={15} aria-hidden /> },
    { id: "comment", label: "Comment: click on something", icon: <MessageSquare size={15} aria-hidden /> },
    { id: "draw", label: "Draw: mark it, then add words if you like", icon: <Pencil size={15} aria-hidden /> },
    { id: "tweak", label: "Tweak: click on something, change its values", icon: <SlidersHorizontal size={15} aria-hidden /> },
  ];
  const tabs: { id: Side; label: string }[] = [
    { id: "comments", label: open.length ? `Comments ${open.length}` : "Comments" }, { id: "tweak", label: "Tweak" },
    ...(meta && meta.pages.length > 1 ? [{ id: "remix" as Side, label: "Remix" }] : []),
    { id: "critique", label: "Critique" }, { id: "refs", label: "Refs" },
  ];
  const w = WIDTHS[width];

  return (
    <section className="dg" aria-label="Design">
      <header className="dg-bar">
        <button type="button" className="dg-btn dg-close" title={inTab ? "Close this tab" : "Back to the chat"} onClick={onClose}><X size={15} aria-hidden /><span>Close</span></button>
        {inTab ? (
          // The board beside the chat with nothing else on screen (App's design view): the side
          // panels step aside. This tab closes; that view's Tab button brings it back as one.
          <button type="button" className="dg-btn" title="Focus: the board beside the chat, the side panels out of the way"
            aria-label="Focus" onClick={() => {
              // That view is the open chat's, so a board opened from a Butler's row goes to its own
              // chat first (its comments, and its way back to the Butler), once that one is on screen.
              onClose();
              if (session) openSession(session);
              window.setTimeout(() => window.dispatchEvent(new CustomEvent("mystical:design", { detail: { board: boardId } })), 80);
            }}>
            <Maximize2 size={14} aria-hidden /><span>Focus</span>
          </button>
        ) : null}
        {!inTab && session ? (
          <button type="button" className="dg-btn" title="Open this board in a tab of its own, beside the chat's: it keeps its page, comments and place while you switch away"
            aria-label="Open in a tab" onClick={() => { openItemTab({ kind: "design", session, board: boardId }, meta?.title); onClose(); }}>
            <SquareArrowOutUpRight size={14} aria-hidden /><span>Tab</span>
          </button>
        ) : null}
        <label className="dg-page">
          <span className="sr-only">Page</span>
          <select value={page} onChange={(e) => goTo(e.target.value)} aria-label="Page">
            {(meta?.pages ?? []).map((p) => <option key={p.name} value={p.name}>{p.name}{p.direction ? ` · ${p.direction}` : ""}</option>)}
          </select>
        </label>
        {far ? <span className="dg-live" title={`This design is on ${far}. Your comments go to its chat there.`}>On {far}</span> : <form className="dg-url" onSubmit={(e) => { e.preventDefault(); go(bar); }}>
          <input value={bar} placeholder="Open an address: localhost:5173" aria-label="Address" spellCheck={false} onChange={(e) => setBar(e.target.value)}
            onFocus={() => { barFocused.current = true; }} onBlur={() => { barFocused.current = false; }} />
          {useBrowser ? <button type="button" className="dg-btn" title="Back" aria-label="Back" onClick={() => liveRef.current?.back()}><ArrowLeft size={14} aria-hidden /></button> : null}
          {useBrowser ? <button type="button" className="dg-btn" title="Forward" aria-label="Forward" onClick={() => liveRef.current?.forward()}><ArrowRight size={14} aria-hidden /></button> : null}
          {live ? <button type="button" className="dg-btn" title="Reload" aria-label="Reload" onClick={() => (useBrowser ? liveRef.current?.reload() : setReload((n) => n + 1))}><RotateCw size={14} aria-hidden /></button> : null}
          {live ? <button type="button" className="dg-btn" title="Open in the Mystical browser: a real window, for a site whose sign-in or security won't load here" aria-label="Open in Mystical browser" onClick={inBrowser}><AppWindow size={14} aria-hidden /></button> : null}
        </form>}
        {useBrowser && bst ? (
          <div className="dg-group" role="radiogroup" aria-label="Browser">
            {(["stream", "native"] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={bst.mode === m} className="dg-btn dg-mode"
                disabled={m === "native" && !bst.nativeHere && bst.mode !== "native"}
                title={m === "stream"
                  ? `Streamed: Chromium on the computer running Mystical, drawn here. Real input; its own sign-ins.${bst.default === "stream" ? " (The default.)" : ""}`
                  : bst.nativeHere ? `Native: the desktop app's own web view. Its own sign-ins.${bst.default === "native" ? " (The default.)" : ""}`
                    : "Native: only in the desktop app (Mystical.app, Mystical.exe or the Linux window). Here the page streams."}
                onClick={() => { if (bst.mode !== m) { liveRef.current?.setMode(m); tell(`Switched to ${m === "native" ? "the native view" : "the streamed browser"}: it keeps its own sign-ins.`); } }}>
                {m === "stream" ? "Stream" : "Native"}
              </button>
            ))}
          </div>
        ) : null}
        {useBrowser ? (
          sure ? (
            <span className="dg-group">
              <button type="button" className="dg-btn dg-danger" onClick={() => { setSure(false); liveRef.current?.clear(bst?.mode ?? "stream"); tell("Clearing this project's cookies and storage…"); }}>Clear {bst?.mode === "native" ? "native" : "streamed"}</button>
              <button type="button" className="dg-btn dg-danger" onClick={() => { setSure(false); liveRef.current?.clear("both"); tell("Clearing both browsers' cookies and storage…"); }}>Both</button>
              <button type="button" className="dg-btn" onClick={() => setSure(false)}>Keep</button>
            </span>
          ) : <button type="button" className="dg-btn" title="Clear storage: sign this project out of the browser (cookies, local storage, cache). Nothing else clears it." aria-label="Clear storage" onClick={() => setSure(true)}><Trash2 size={14} aria-hidden /></button>
        ) : null}
        <div className="dg-group" role="radiogroup" aria-label="Tool">
          {tools.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={tool === t.id} className="dg-btn" title={t.label} aria-label={t.label}
              onClick={() => { setTool(t.id); if (t.id === "tweak") setSide("tweak"); }}>{t.icon}</button>
          ))}
        </div>
        <div className="dg-group" role="radiogroup" aria-label="Width">
          {([["desktop", Monitor], ["tablet", Tablet], ["phone", Smartphone]] as const).map(([id, Icon]) => (
            <button key={id} type="button" role="radio" aria-checked={width === id} className="dg-btn" title={`${id[0].toUpperCase()}${id.slice(1)} width`} aria-label={`${id} width`} onClick={() => setWidth(id)}><Icon size={15} aria-hidden /></button>
          ))}
        </div>
        <select className="dg-theme" value={theme} onChange={(e) => setTheme(e.target.value)} aria-label="Colour scheme">
          <option value="">Page's theme</option><option value="light">Light</option><option value="dark">Dark</option>
        </select>
        <button type="button" className="dg-btn" aria-pressed={compareTo !== null} disabled={versions.length < 2}
          title={versions.length < 2 ? "Before and after: there's no earlier version yet" : "Before and after"}
          onClick={() => setCompareTo(compareTo === null ? versions[versions.length - 2] : null)}><Columns2 size={15} aria-hidden /></button>
        {compareTo !== null ? (
          <select value={compareTo} onChange={(e) => setCompareTo(Number(e.target.value))} aria-label="Compare with version">
            {versions.slice(0, -1).reverse().map((v) => <option key={v} value={v}>Version {v}</option>)}
          </select>
        ) : null}
        <span className="dg-live" title={current?.file}>{version ? `v${version}` : ""}</span>
        {said ? <span className="dg-said" role="status">{said}</span> : null}
        <span className="dg-grow" />
        {chrome}
      </header>
      <div className="dg-main">
        <div className="dg-stage" ref={stage}>
          {error ? <div className="dg-note">{error}{live && !far ? <> {browserBtn}</> : null}</div> : null}
          {missing ? <div className="dg-note">This page's file is gone.</div> : null}
          {live && far ? <div className="dg-note">This page is at an address on {far} ({live}), so it only opens there. Open this design in Mystical on {far}.</div> : null}
          {live && !local && !useBrowser && !far ? <div className="dg-note">A page at an address opens on the computer running Mystical, not here.</div> : null}
          {silent ? <div className="dg-note">The page stopped answering, so the tools can't reach it. It may have navigated away (a sign-in often does): switch pages to reload it, or {browserBtn}</div> : null}
          {!meta && !error ? <div className="dg-note">Opening…</div> : null}
          <div className="dg-sheet" hidden={!!live && !!far} style={w ? { width: w } : undefined}>
            {useBrowser && live ? (
              <BrowserStage ref={liveRef} session={session!} url={live} script={SCRIPT}
                onMessage={(m) => fromPage.current(m as Record<string, unknown> & { el?: Picked })}
                onState={(b) => { setBst(b); if (!barFocused.current && b.url && /^https?:/.test(b.url)) setBar(b.url); if (b.connected) { answered.current = Date.now(); setSilent(false); } }}
                onError={(e) => { if (/No Chromium/.test(e)) setLegacy(true); tell(e); }} />
            ) : null}
            {live && src && !useBrowser ? (
              // Its own origin (bridge/design_proxy.py), so same-origin here gives it nothing of ours.
              <iframe ref={frame} key={`${page}-${reload}`} title={page} className="dg-frame" sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads" src={src} />
            ) : null}
            {!live && doc ? (
              <iframe ref={frame} key={`${page}`} title={page} className="dg-frame" sandbox="allow-scripts" srcDoc={doc} onLoad={loaded} data-hash={hash} />
            ) : null}
            {compareTo !== null && beforeDoc ? (
              <>
                <iframe ref={beforeFrame} title={`Version ${compareTo}`} className="dg-frame dg-before" sandbox="allow-scripts" srcDoc={beforeDoc} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
                <div className="dg-split" style={{ left: `${split}%` }} aria-hidden />
                <span className="dg-tag" style={{ left: 8 }}>Version {compareTo}</span>
                <span className="dg-tag" style={{ right: 8 }}>Now</span>
                <input className="dg-slider" type="range" min={0} max={100} value={split} aria-label="Before and after" onChange={(e) => setSplit(Number(e.target.value))} />
              </>
            ) : null}
          </div>
        </div>
        {side && !(live && far) ? (
          <aside className="dg-side">
            <div className="dg-tabs" role="tablist">
              {tabs.map((t) => <button key={t.id} type="button" role="tab" aria-selected={side === t.id} onClick={() => setSide(t.id)}>{t.label}</button>)}
              <button type="button" className="dg-hide" aria-label="Hide this panel" title="Hide this panel" onClick={() => setSide(null)}>×</button>
            </div>
            <div className="dg-panel">
              {side === "comments" ? (
                <>
                  {mine.length ? (
                    <ol className="dg-list">
                      {mine.map((c, i) => (
                        <li key={c.id} data-sent={c.status === "sent" || undefined}>
                          <button type="button" className="dg-item" onClick={() => {
                            const box = stageBox();
                            setEditing({ comment: c, left: Math.max(8, (box?.right ?? 320) - 300), top: Math.min((box?.top ?? 60) + 40 + i * 8, window.innerHeight - 190), fresh: false });
                          }}>
                            <span className="dg-n">{c.kind === "tweak" ? "≈" : mine.filter((x) => x.kind !== "tweak").indexOf(c) + 1}</span>
                            <span className="dg-what">
                              {c.kind === "tweak" ? (c.changes ?? []).map((ch) => `${ch.prop}: ${ch.to}`).join("; ") : c.text || <em>Drawing, no words</em>}
                              {c.about ? <small>{c.about}</small> : null}
                              {c.status === "sent" ? <small>Sent</small> : null}
                            </span>
                          </button>
                          <button type="button" className="dg-drop" aria-label="Remove" title="Remove" onClick={() => void dropComment(c.id)}><Eraser size={13} aria-hidden /></button>
                        </li>
                      ))}
                    </ol>
                  ) : <p className="dg-empty">Pick the comment tool and click on the page, or draw on it. Nothing goes to the agent until you send it.</p>}
                  <textarea className="dg-note-in" rows={2} value={note} placeholder="Anything else to say with these" onChange={(e) => setNote(e.target.value)} />
                  <button type="button" className="dg-send" disabled={!open.length} onClick={sendComments}>{open.length ? `Send ${open.length} to the agent` : "Nothing new to send"}</button>
                </>
              ) : null}
              {side === "tweak" ? (
                <div className="dg-tweaks">
                  {picked ? (
                    <>
                      <p className="dg-about">{picked.about}</p>
                      {TWEAKS.map((t) => {
                        const value = picked.styles[t.prop] ?? "";
                        return (
                          <label key={t.css} className="dg-field">
                            <span>{t.label}</span>
                            {t.color
                              ? <input type="color" defaultValue={toHex(value)} key={`${picked.selector}${t.css}`} onChange={(e) => tweak(picked.selector, picked.about, t.css, value, e.target.value)} />
                              : <input type="text" defaultValue={value} key={`${picked.selector}${t.css}`} onBlur={(e) => { if (e.target.value !== value) tweak(picked.selector, picked.about, t.css, value, e.target.value); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />}
                          </label>
                        );
                      })}
                    </>
                  ) : <p className="dg-empty">Pick the tweak tool and click on something. Your changes show at once and cost nothing, and they go to the agent as exact values with your comments.</p>}
                  {Object.keys(vars).length ? <h5>Page variables</h5> : null}
                  {Object.entries(vars).slice(0, 40).map(([name, value]) => (
                    <label key={name} className="dg-field">
                      <span title={name}>{name}</span>
                      {/^(#|rgb|hsl)/i.test(value) && /^#[0-9a-f]{6}$/i.test(value)
                        ? <input type="color" defaultValue={value} onChange={(e) => tweak(":root", "the page's variables", name, value, e.target.value)} />
                        : <input type="text" defaultValue={value} onBlur={(e) => { if (e.target.value !== value) tweak(":root", "the page's variables", name, value, e.target.value); }} />}
                    </label>
                  ))}
                </div>
              ) : null}
              {side === "remix" && meta ? (
                <div className="dg-remix">
                  <p className="dg-empty">Take each part from whichever direction has it right. Or go with one as it is:</p>
                  <div className="dg-pick">
                    {meta.pages.map((p) => <button key={p.name} type="button" className="dg-chip" onClick={() => void send(`Go with "${p.name}" on the board "${meta.title}" (board ${meta.id}). Take it further from there.`)}>{p.name}</button>)}
                  </div>
                  {ASPECTS.map((a) => (
                    <label key={a} className="dg-field">
                      <span>{a}</span>
                      <select value={picks[a] ?? ""} onChange={(e) => setPicks((x) => ({ ...x, [a]: e.target.value }))}>
                        <option value="">Up to the agent</option>
                        {meta.pages.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                      </select>
                    </label>
                  ))}
                  <textarea className="dg-note-in" rows={2} value={remixNote} placeholder="Anything else about the mix" onChange={(e) => setRemixNote(e.target.value)} />
                  <button type="button" className="dg-send" disabled={!Object.values(picks).some(Boolean)} onClick={() => void send(remixMessage(meta, picks, remixNote))}>Send the remix</button>
                </div>
              ) : null}
              {side === "critique" ? (
                <div className="dg-critic">
                  {!critique || critique.state === "failed" ? <p className="dg-empty">{critique?.error ?? "A separate model, which can only read, looks at this page on phone and desktop and lists its problems, worst first. It takes a minute or two."}</p> : null}
                  {critique?.state === "running" ? <p className="dg-empty">Reviewing…</p> : null}
                  {critique?.state === "done" ? (
                    <>
                      <p className="dg-verdict">{critique.verdict}</p>
                      <ol className="dg-fixes">{(critique.fixes ?? []).map((f, i) => (
                        <li key={i}>
                          {f.severity ? <span className="dg-sev" data-sev={f.severity}>{f.severity}{f.heuristic ? <i> · {f.heuristic}</i> : null}</span> : null}
                          <b>{f.where}</b> {f.fix}
                        </li>
                      ))}</ol>
                      <button type="button" className="dg-send" onClick={() => void send(critiqueMessage(page, boardId, critique.verdict ?? "", critique.fixes ?? []))}>Send the fixes to the agent</button>
                    </>
                  ) : null}
                  <button type="button" className="dg-btn dg-wide" disabled={critique?.state === "running"} onClick={() => askCritic(true)}>{critique?.state === "done" ? "Review again" : "Review this page"}</button>
                </div>
              ) : null}
              {side === "refs" ? (
                <div className="dg-refs">
                  <form onSubmit={(e) => { e.preventDefault(); if (refUrl.trim()) void addRef({ url: refUrl.trim() }); }}>
                    <input type="url" value={refUrl} placeholder="A page you like: https://…" aria-label="Reference address" onChange={(e) => setRefUrl(e.target.value)} />
                    <button type="submit" className="dg-btn" disabled={!refUrl.trim()}>Read</button>
                  </form>
                  <label className="dg-btn dg-wide dg-file">Or keep a screenshot<input type="file" accept="image/*" onChange={(e) => addRefImage(e.target.files?.[0])} /></label>
                  {refs.length ? refs.map((r) => (
                    <div key={r.id} className="dg-ref">
                      <b>{r.name}</b>
                      {r.style ? <small>{Array.isArray(r.style.fonts) ? (r.style.fonts as string[]).slice(0, 3).join(", ") : ""}</small> : null}
                      <button type="button" className="dg-chip" onClick={() => void send(`Take direction from this reference for "${meta?.title}" (board ${boardId}): ${r.name}${r.url ? ` (${r.url})` : ""}${r.path ? `, screenshot at ${r.path}` : ""}.${r.style ? ` What it uses: ${JSON.stringify(r.style)}.` : ""} Use it as a direction, and don't copy its content or code.`)}>Design like this</button>
                    </div>
                  )) : <p className="dg-empty">Give it a page or a screenshot you like, and agents and the critic will have something real to go by.</p>}
                </div>
              ) : null}
            </div>
          </aside>
        ) : live && far ? null : <button type="button" className="dg-show" onClick={() => setSide("comments")}>Comments{open.length ? ` ${open.length}` : ""}</button>}
      </div>
      {editing ? createPortal(<Editor key={editing.comment.id} editing={editing} onDone={finishEdit} onDrop={editing.fresh ? undefined : () => void dropComment(editing.comment.id)} />, document.body) : null}
    </section>
  );
}

function Editor({ editing, onDone, onDrop }: { editing: Editing; onDone: (text: string) => void | Promise<void>; onDrop?: () => void }) {
  const [text, setText] = useState(editing.comment.text);
  const c = editing.comment;
  return (
    <div className="dg-editor" role="dialog" aria-label="Comment" style={{ left: editing.left, top: editing.top }}>
      {c.about ? <small>{c.about}</small> : null}
      <textarea autoFocus rows={3} value={text} placeholder={c.kind === "draw" ? "Add words, or leave it as a drawing" : "What should change?"}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void onDone(text);
          if (e.key === "Escape") void onDone(editing.fresh ? "" : c.text);
        }} />
      <div>
        {onDrop ? <button type="button" className="dg-btn" onClick={onDrop}>Remove</button> : null}
        <span className="dg-grow" />
        <button type="button" className="dg-btn" onClick={() => void onDone(editing.fresh ? "" : c.text)}>Cancel</button>
        <button type="button" className="dg-send" onClick={() => void onDone(text)}>Save</button>
      </div>
    </div>
  );
}

/** A board opens as a tab of the files pane beside the chat (App openItem docks it there). With
 *  no chat to tie it to, the design view takes it, as before. */
export const openBoard = (session: string | null | undefined, board: string, title?: string) => {
  if (session) openItemTab({ kind: "design", session, board }, title);
  else window.dispatchEvent(new CustomEvent("mystical:design", { detail: { board } }));
};

/** A board in the chat: the button that opens it. */
export function DesignCard({ board, title, pages }: { board: string; title: string; pages: string[] }) {
  const session = useRefSession();
  return (
    <div className="dg-card">
      <div className="dg-card-text">
        <b>{title}</b>
        <small>{pages.length > 1 ? `${pages.length} pages: ${pages.join(", ")}` : pages[0]}</small>
      </div>
      {/* Into the files pane beside the chat, as a tab (App openItem); its header's Focus gives it the whole window. */}
      <button type="button" className="dg-send" onClick={() => openBoard(session, board, title)}>Preview design</button>
    </div>
  );
}

/** open_site's card (bridge/site_browser.py): the Mystical browser this chat opened, and its pins not sent yet. */
export function BrowserCard({ session: given, url, profile }: { session?: string | null; url: string; profile: string }) {
  const open = useRefSession();
  const session = given ?? open;
  const o = main.browser({ session_id: session ?? "", op: "state", url });
  const st = useQuery({ ...o, enabled: !!session }).data ?? null;
  const [bad, setBad] = useState("");
  const poll = () => reread(o.queryKey);
  const act = (op: string) => {
    if (!session) return;
    setBad("");
    designCall(session, "browser", { op, url }).then(poll, (e) => setBad(e instanceof Error ? e.message : "Couldn't reach the browser."));
  };
  return (
    <div className="dg-card dg-browser">
      <div className="dg-card-text">
        <b><span className="dg-browser-dot" data-on={st?.running ? "" : undefined} aria-hidden />Mystical browser{st ? (st.running ? " · live" : "") : ""}</b>
        <small>{url}</small>
        <small>{st?.pinned ? <span className="dg-browser-pins">{st.pinned} pinned, not sent · </span> : null}{st?.to ? `each Send starts a new chat from “${st.to}”` : "each Send starts a new chat on this project"} · profile {profile}</small>
      </div>
      <button type="button" className="dg-btn" disabled={!st?.running} title="Quits the Mystical browser, every tab" onClick={() => act("close")}>Close</button>
      <button type="button" className="dg-send dg-browser-go" onClick={() => act(st?.running ? "front" : "open")}>{st?.running ? "Bring to front" : "Open again"}</button>
      {bad ? <p className="ds-err" role="alert">{bad}</p> : null}
    </div>
  );
}

/** A project's boards: the design tab. */
export function DesignBoards({ onAsk, view }: { onAsk?: (text: string) => void; view?: (path: string, line?: number, at?: { x: number; y: number }) => void }) {
  const session = useRefSession();
  const [boards, setBoards] = useState<DesignBoard[] | null>(null);
  const [confirm, setConfirm] = useState("");
  const [address, setAddress] = useState("");
  const [bad, setBad] = useState("");
  const load = useCallback(() => {
    if (!session) { setBoards([]); return; }
    designCall<{ boards: DesignBoard[] }>(session, "design-boards").then((r) => setBoards(r.boards), () => setBoards([]));
  }, [session]);
  useEffect(load, [load]);
  return (
    <>
    <DesignSystem onAsk={onAsk} view={view} />
    <h4 className="dg-boards-h">Designs</h4>
    <div className="dg-boards">
      <form className="dg-open" onSubmit={(e) => { e.preventDefault(); if (session && address.trim()) void designCall<{ board: string }>(session, "design-url", { url: address }).then((r) => { setAddress(""); load(); openBoard(session, r.board); }, (err) => setBad(err instanceof Error ? err.message : "Couldn't open it.")); }}>
        <input value={address} placeholder="Open an address to point at" aria-label="Open an address" spellCheck={false} onChange={(e) => { setAddress(e.target.value); setBad(""); }} />
        <button type="submit" className="dg-btn" disabled={!address.trim()}>Open</button>
      </form>
      {bad ? <p className="ds-err" role="alert">{bad}</p> : null}
      {boards && !boards.length ? <p className="dg-empty">No designs in this project yet. Ask an agent to design something, and its boards will be kept here.</p> : null}
      {(boards ?? []).map((b) => (
        <div key={b.id} className="dg-card">
          <div className="dg-card-text">
            <b>{b.title}</b>
            <small>{b.pages.length} {b.pages.length === 1 ? "page" : "pages"}{b.open ? `, ${b.open} unsent` : ""}</small>
          </div>
          <button type="button" className="dg-btn" onClick={() => openBoard(session, b.id, b.title)}>Open</button>
          {confirm === b.id ? (
            <button type="button" className="dg-btn dg-danger" onClick={() => { setConfirm(""); void designCall(session ?? "", "design-delete", { board: b.id }).then(load); }}>Really delete</button>
          ) : <button type="button" className="dg-btn" onClick={() => setConfirm(b.id)}>Delete</button>}
        </div>
      ))}
    </div>
    </>
  );
}
