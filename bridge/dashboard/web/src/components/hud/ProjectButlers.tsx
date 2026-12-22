// Project-level Butler shortcuts. Only a settled hover or keyboard focus asks
// for counts. Both popups escape the scrolling session list and its clipping.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { ConciergeBell } from "lucide-react";
import type { SessionBrief } from "../../api";
import { machineName } from "../../lib/agents";
import type { StateView } from "../../lib/lanes";
import { butlerName, DIRECT_BUTLERS, initials } from "../../lib/projectbutlers";
import { main } from "../../lib/queries";
import { ago } from "../../lib/surfaces";

function Popup({ anchor, children, menu, id, close }: {
  anchor: HTMLElement; children: ReactNode; menu?: boolean; id: string; close: () => void;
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

  return createPortal(
    <div ref={box} id={id} title="" role={menu ? "menu" : "tooltip"} aria-label={menu ? "More Butlers" : undefined}
      className={menu ? "pbut-menu" : "pbut-tip"}
      onKeyDown={(e) => {
        if (!menu) return;
        const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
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

export function ProjectButlers({ rows, selectedId, viewOf, onOpen }: {
  rows: SessionBrief[]; selectedId: string | null; viewOf: (s: SessionBrief) => StateView; onOpen: (s: SessionBrief) => void;
}) {
  const id = useId();
  const [menu, setMenu] = useState<HTMLButtonElement | null>(null);
  const [tip, setTip] = useState<{ anchor: HTMLButtonElement; sid: string } | null>(null);
  const timer = useRef(0);
  const hide = useCallback(() => { window.clearTimeout(timer.current); setTip(null); }, []);
  const close = useCallback(() => { hide(); setMenu(null); }, [hide]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const direct = rows.slice(0, DIRECT_BUTLERS);
  const rest = rows.slice(DIRECT_BUTLERS);
  const labels = initials(direct);
  const extra = menu && rest.length > 0;
  useEffect(() => { if (!rest.length && menu) close(); }, [rest.length, menu, close]);
  const preview = tip && (extra ? rest : direct).find((s) => s.id === tip.sid);
  const button = (s: SessionBrief, i: number, inMenu: boolean) => {
    const v = viewOf(s);
    const name = butlerName(s);
    return (
      <button key={s.id} type="button" className="pbut-open" role={inMenu ? "menuitem" : undefined}
        aria-current={selectedId === s.id ? "page" : undefined}
        aria-label={`Open Butler ${name}`} aria-describedby={preview?.id === s.id ? id : undefined}
        onMouseEnter={(e) => {
          const anchor = e.currentTarget;
          hide();
          if (!extra || inMenu) timer.current = window.setTimeout(() => setTip({ anchor, sid: s.id }), 300);
        }} onMouseLeave={hide}
        onFocus={(e) => {
          hide();
          if (e.currentTarget.matches(":focus-visible")) setTip({ anchor: e.currentTarget, sid: s.id });
        }} onBlur={hide}
        onClick={() => { close(); onOpen(s); }}>
        {inMenu ? <><span>{name}</span><small>{ago(s.asked ?? s.updated)}</small></> :
          rows.length === 1 ? <ConciergeBell size={14} /> : labels[i]}
        {(v.lane === "ask" || v.lane === "work") && <i style={{ background: v.c }} />}
      </button>
    );
  };
  return (
    <span className="proj-butlers" title="" role="group" aria-label="Project Butlers"
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target instanceof HTMLButtonElement) {
          e.preventDefault(); e.stopPropagation();
          if (!e.repeat) e.target.click();
        }
      }}
      onClick={(e) => e.stopPropagation()} onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      {rows.length > 1 && <ConciergeBell size={13} aria-hidden="true" />}
      {direct.map((s, i) => button(s, i, false))}
      {rest.length > 0 && <button className="pbut-more" type="button" aria-label={`${rest.length} more Butler${rest.length === 1 ? "" : "s"}`}
        aria-haspopup="menu" aria-expanded={!!extra} aria-controls={extra ? id + "-menu" : undefined}
        onClick={(e) => { hide(); setMenu(menu ? null : e.currentTarget); }}>+{rest.length}</button>}
      {extra && <Popup anchor={menu} menu id={id + "-menu"} close={close}>
        {rest.map((s, i) => button(s, i, true))}
      </Popup>}
      {tip && preview && <Popup anchor={tip.anchor} id={id} close={hide}>
        <Details s={preview} state={viewOf(preview)} />
      </Popup>}
    </span>
  );
}
