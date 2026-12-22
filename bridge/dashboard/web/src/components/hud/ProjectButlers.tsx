// Project-level Butler shortcuts. Only a settled hover or keyboard focus asks
// for counts. Both popups escape the scrolling session list and its clipping.
// Dismissing sits away from the click that opens: in the preview (which the pointer can
// move into), as the × ending a "+N more" row, and on Delete for a focused one. A finger has
// none of the first and last, so on touch that menu lists every Butler, and is always there.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { ConciergeBell, Ellipsis, X } from "lucide-react";
import type { SessionBrief } from "../../api";
import { machineName } from "../../lib/agents";
import type { StateView } from "../../lib/lanes";
import { butlerName, DIRECT_BUTLERS, initials } from "../../lib/projectbutlers";
import { main } from "../../lib/queries";
import { ago } from "../../lib/surfaces";

const TOUCH = window.matchMedia("(hover: none), (pointer: coarse)");
const onTouch = (fn: () => void) => { TOUCH.addEventListener("change", fn); return () => TOUCH.removeEventListener("change", fn); };

function Popup({ anchor, children, menu, id, close, onEnter, onLeave, onNear }: {
  anchor: HTMLElement; children: ReactNode; menu?: boolean; id: string; close: () => void; onEnter?: () => void; onLeave?: () => void;
  onNear?: () => void;   // the pointer is on its way here
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const w = el.offsetWidth, h = el.offsetHeight;
      // Leave the other shortcuts uncovered while moving between them.
      const right = anchor.closest(".projhead, .pbut-menu")?.getBoundingClientRect().right ?? a.right;
      const beside = !menu && right + 16 + w <= window.innerWidth;
      const x = beside ? right + 8 : a.right - w;
      const y = beside ? a.top + (a.height - h) / 2 :
        a.bottom + 14 + h <= window.innerHeight ? a.bottom + 6 : a.top - h - 6;
      el.style.left = Math.max(8, Math.min(x, window.innerWidth - w - 8)) + "px";
      el.style.top = Math.max(8, Math.min(y, window.innerHeight - h - 8)) + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    if (menu) el.querySelector("button")?.focus({ preventScroll: true });
    return () => observer.disconnect();
  }, [anchor, menu]);
  useEffect(() => {
    const dismiss = (e: Event) => {
      if (e.target instanceof Node && !box.current?.contains(e.target) && !anchor.contains(e.target)) close();
    };
    const scroll = (e: Event) => { if (e.target instanceof Node && e.target.contains(anchor)) close(); };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") { close(); if (menu) anchor.focus({ preventScroll: true }); }
    };
    document.addEventListener("pointerdown", dismiss);
    // Tooltip blur is handled by its own trigger. A global focusin there
    // would dismiss the next item's preview as the arrow keys move focus.
    if (menu) document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", close);
    };
  }, [anchor, close, menu]);
  useEffect(() => {
    if (!onNear) return;
    let was = Infinity;
    const move = (e: PointerEvent) => {
      const r = box.current!.getBoundingClientRect();
      const d = Math.hypot(Math.max(r.left - e.clientX, 0, e.clientX - r.right), Math.max(r.top - e.clientY, 0, e.clientY - r.bottom));
      if (d > 0 && d < was) onNear();
      was = d;
    };
    document.addEventListener("pointermove", move);
    return () => document.removeEventListener("pointermove", move);
  }, [onNear]);

  return createPortal(
    <div ref={box} id={menu ? id : undefined} title="" role={menu ? "menu" : undefined} aria-label={menu ? "Butlers" : undefined}
      className={menu ? "pbut-menu" : "pbut-tip"} onMouseEnter={onEnter} onMouseLeave={onLeave}
      onKeyDown={(e) => {
        if (!menu) return;
        // Up and down go by Butler; left and right between opening one and its ×.
        const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(".pbut-open"));
        const at = document.activeElement?.closest(".pbut-row");
        const i = buttons.findIndex((x) => x.parentElement === at);
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault(); e.stopPropagation();
          at?.querySelector<HTMLButtonElement>(e.key === "ArrowRight" ? ".pbut-x" : ".pbut-open")?.focus();
          return;
        }
        const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: buttons.length - 1 }[e.key];
        if (next != null) {
          e.preventDefault(); e.stopPropagation();
          buttons[(next + buttons.length) % buttons.length]?.focus();
        }
      }}>{children}</div>, document.body);
}

function Details({ s, state }: { s: SessionBrief; state: StateView }) {
  const { data, isError } = useQuery(main.butlerCounts({ session: s.id, summary: 1 }));
  const node = s.mirror?.node || s.node;
  const last = s.asked ?? s.updated;
  const when = ago(last);
  const name = butlerName(s);
  return <>
    <strong><ConciergeBell size={14} />{name}</strong>
    {s.title && name !== s.title && <div>{s.title}</div>}
    <div style={{ color: state.c }}>{state.t}</div>
    <div>Last used {when === "now" ? "just now" : when + " ago"} · {new Date(last * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</div>
    <div>{isError ? "Task counts unavailable" : !data ? "Loading tasks…" :
      `${data.total} task${data.total === 1 ? "" : "s"} · ${data.open} open${data.archived ? ` · ${data.archived} archived` : ""}`}</div>
    <small>{[node && machineName(node), s.branch, s.model].filter(Boolean).join(" · ")}</small>
  </>;
}

// Closes the preview on screen. One at a time over every project: focus in one and the pointer
// in another would show two, each with a Dismiss.
let closeShown: (() => void) | null = null;

export function ProjectButlers({ rows, selectedId, viewOf, onOpen, onDismiss }: {
  rows: SessionBrief[]; selectedId: string | null; viewOf: (s: SessionBrief) => StateView; onOpen: (s: SessionBrief) => void;
  onDismiss?: (s: SessionBrief) => void;
}) {
  const id = useId();
  const [menu, setMenu] = useState<HTMLButtonElement | null>(null);
  const [tip, setTip] = useState<{ anchor: HTMLButtonElement; sid: string } | null>(null);
  const timer = useRef(0);
  const box = useRef<HTMLSpanElement>(null);
  const refocus = useRef(-1);   // the row a keyboard dismissal left: focus goes to the one now there
  const due = useRef<(() => void) | null>(null);
  const stay = useCallback(() => { window.clearTimeout(timer.current); due.current = null; }, []);
  const later = useCallback((fn: () => void, ms: number) => {
    const arm = () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => { due.current = null; fn(); }, ms);
    };
    due.current = arm;
    arm();
  }, []);
  const hide = useCallback(() => { stay(); setTip(null); }, [stay]);
  const show = (anchor: HTMLButtonElement, sid: string) => {
    if (closeShown !== hide) closeShown?.();
    closeShown = hide;
    setTip({ anchor, sid });
  };
  const leave = () => later(hide, 250);
  // However slowly the pointer crosses to the preview, over the other shortcuts and NEW, what
  // would hide or swap it waits until the pointer stops or turns away.
  const near = useCallback(() => due.current?.(), []);
  const close = useCallback(() => { hide(); setMenu(null); }, [hide]);
  useEffect(() => () => { window.clearTimeout(timer.current); if (closeShown === hide) closeShown = null; }, [hide]);
  const direct = rows.slice(0, DIRECT_BUTLERS);
  const rest = rows.slice(DIRECT_BUTLERS);
  const touch = useSyncExternalStore(onTouch, () => TOUCH.matches) && !!onDismiss;
  const listed = touch ? rows : rest;
  const labels = initials(direct);
  const extra = menu && listed.length > 0;
  useEffect(() => { if (!listed.length && menu) close(); }, [listed.length, menu, close]);
  useEffect(() => {
    const i = refocus.current;
    if (i < 0) return;
    refocus.current = -1;
    const shown = (extra && document.getElementById(id + "-menu")) || box.current;
    const buttons = shown?.querySelectorAll<HTMLButtonElement>(".pbut-open");
    buttons?.[Math.min(i, buttons.length - 1)]?.focus();
  }, [rows, extra, id]);
  const dismiss = (s: SessionBrief, i = -1) => { hide(); refocus.current = i; onDismiss?.(s); };
  const preview = tip && (extra ? listed : direct).find((s) => s.id === tip.sid);
  const button = (s: SessionBrief, i: number, inMenu: boolean) => {
    const v = viewOf(s);
    const name = butlerName(s);
    const open = (
      <button key={s.id} type="button" className="pbut-open" role={inMenu ? "menuitem" : undefined}
        aria-current={selectedId === s.id ? "page" : undefined}
        aria-label={`Open Butler ${name}`} aria-keyshortcuts={onDismiss && "Delete"} aria-describedby={preview?.id === s.id ? id : undefined}
        onMouseEnter={(e) => {
          const anchor = e.currentTarget;
          stay();
          if (extra && !inMenu) hide();
          else later(() => show(anchor, s.id), 300);
        }} onMouseLeave={leave}
        onKeyDown={(e) => {
          if (!onDismiss || (e.key !== "Delete" && e.key !== "Backspace")) return;
          e.preventDefault(); e.stopPropagation();
          if (!e.repeat) dismiss(s, i);
        }}
        onFocus={(e) => {
          hide();
          if (e.currentTarget.matches(":focus-visible")) show(e.currentTarget, s.id);
        }} onBlur={hide}
        onClick={() => { close(); onOpen(s); }}>
        {inMenu ? <><span>{name}</span><small>{ago(s.asked ?? s.updated)}</small></> :
          rows.length === 1 ? <ConciergeBell size={14} /> : labels[i]}
        {(v.lane === "ask" || v.lane === "work") && <i style={{ background: v.c }} />}
      </button>
    );
    if (!inMenu) return open;
    return (
      <div key={s.id} role="none" className="pbut-row">
        {open}
        {onDismiss && <button type="button" role="menuitem" tabIndex={-1} className="pbut-x" aria-label={`Dismiss Butler ${name}`}
          title="Hide this shortcut until you message it" onMouseEnter={hide}
          onClick={(e) => dismiss(s, e.detail ? -1 : i)}><X size={13} aria-hidden="true" /></button>}
      </div>
    );
  };
  return (
    <span ref={box} className="proj-butlers" title="" role="group" aria-label="Project Butlers"
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target instanceof HTMLButtonElement) {
          e.preventDefault(); e.stopPropagation();
          if (!e.repeat) e.target.click();
        }
      }}
      onBlur={(e) => {
        // The menu is outside the folded sidebar's flyout in the page: focus going into it, or lost
        // with a dismissed row, isn't focus leaving the flyout, which would close both.
        const to = e.relatedTarget;
        if (menu && (!to || to.closest(".pbut-menu"))) e.stopPropagation();
      }}
      onClick={(e) => e.stopPropagation()} onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      {rows.length > 1 && <ConciergeBell size={13} aria-hidden="true" />}
      {direct.map((s, i) => button(s, i, false))}
      {listed.length > 0 && <button className="pbut-more" type="button"
        aria-label={touch ? "All Butlers, open or dismiss" : `${rest.length} more Butler${rest.length === 1 ? "" : "s"}`}
        aria-haspopup="menu" aria-expanded={!!extra} aria-controls={extra ? id + "-menu" : undefined}
        onClick={(e) => { hide(); setMenu(menu ? null : e.currentTarget); }}>{rest.length ? `+${rest.length}` : <Ellipsis size={14} aria-hidden="true" />}</button>}
      {extra && <Popup anchor={menu} menu id={id + "-menu"} close={close}>
        {listed.map((s, i) => button(s, i, true))}
        {touch && <p role="none" className="pbut-hint">× hides a shortcut until you message it</p>}
      </Popup>}
      {tip && preview && <Popup anchor={tip.anchor} id={id} close={hide} onEnter={stay} onLeave={leave} onNear={near}>
        <div role="tooltip" id={id}><Details s={preview} state={viewOf(preview)} /></div>
        {onDismiss && <div className="pbut-foot">
          {/* Keep the shortcut's focus: its blur would take the preview away before the click. */}
          <button type="button" tabIndex={-1} className="pbut-dismiss" aria-label={`Dismiss Butler ${butlerName(preview)}`}
            onMouseDown={(e) => e.preventDefault()} onClick={() => dismiss(preview)}><X size={13} aria-hidden="true" />Dismiss<kbd>Del</kbd></button>
          <small>Hides this shortcut until you message it</small>
        </div>}
      </Popup>}
    </span>
  );
}
