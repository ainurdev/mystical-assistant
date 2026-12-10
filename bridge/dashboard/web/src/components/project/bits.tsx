/* The PROJECT pane's small parts: a find field, filter chips, a segmented control, a ⋯ menu and
 * a view's thumbnail. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Ellipsis } from "lucide-react";

export function Find({ value, onChange, placeholder, count, onEnter, autoFocus }: {
  value: string; onChange: (v: string) => void; placeholder: string; count?: string; onEnter?: () => void; autoFocus?: boolean;
}) {
  return (
    <div className="pj-find">
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <circle cx="5" cy="5" r="3.6" stroke="currentColor" strokeWidth="1.3" />
        <line x1="7.8" y1="7.8" x2="11" y2="11" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
      <input value={value} placeholder={placeholder} aria-label={placeholder} spellCheck={false} autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.stopPropagation(); if (value) onChange(""); else e.currentTarget.blur(); }
          else if (e.key === "Enter") onEnter?.();
        }} />
      {count ? <span className="pj-find-n">{count}</span> : null}
    </div>
  );
}

export type Chip<T extends string> = { id: T; label: string; n?: number; title?: string };

export function Chips<T extends string>({ label, value, onPick, chips, more }: {
  label: string; value: T; onPick: (v: T) => void; chips: Chip<T>[];
  /** Chips past these go under More ▾. */
  more?: number;
}) {
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const shown = more && chips.length > more + 1 ? chips.slice(0, more) : chips;
  const rest = chips.slice(shown.length);
  const inRest = rest.find((c) => c.id === value);
  const chip = (c: Chip<T>) => (
    <button key={c.id} type="button" role="radio" aria-checked={c.id === value} className="pj-chipf" title={c.title} onClick={() => onPick(c.id)}>
      {c.label}{c.n !== undefined ? <span>{c.n}</span> : null}
    </button>
  );
  return (
    <div className="pj-chips" role="radiogroup" aria-label={label}>
      {shown.map(chip)}
      {inRest ? chip(inRest) : null}
      {rest.length ? <button type="button" className="pj-chipf" aria-haspopup="menu" aria-expanded={!!menu}
        onClick={(e) => setMenu(menu ? null : e.currentTarget.getBoundingClientRect())}>More ▾</button> : null}
      {menu ? <Menu at={menu} onClose={() => setMenu(null)} items={rest.map((c) => ({ label: `${c.label}${c.n !== undefined ? ` · ${c.n}` : ""}`, run: () => onPick(c.id) }))} /> : null}
    </div>
  );
}

export function Segmented<T extends string>({ label, value, onPick, options }: { label: string; value: T; onPick: (v: T) => void; options: { id: T; label: string }[] }) {
  return (
    <div className="pj-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => <button key={o.id} type="button" role="radio" aria-checked={o.id === value} onClick={() => onPick(o.id)}>{o.label}</button>)}
    </div>
  );
}

export type MenuItem = { label: string; run: () => void; danger?: boolean };

/** A small menu under a button, on the page's top layer (the pane clips). */
export function Menu({ at, items, onClose }: { at: DOMRect; items: MenuItem[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const off = (e: Event) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("pointerdown", off, true);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", off, true); window.removeEventListener("keydown", key); };
  }, [onClose]);
  const width = 180;
  return createPortal(
    <div ref={box} className="pj-menu" role="menu" style={{ width, left: Math.max(8, Math.min(at.right - width, window.innerWidth - width - 8)),
      ...(at.bottom + 220 < window.innerHeight ? { top: at.bottom + 4 } : { bottom: window.innerHeight - at.top + 4 }) }}>
      {items.map((it) => <button key={it.label} type="button" role="menuitem" data-danger={it.danger || undefined} onClick={() => { onClose(); it.run(); }}>{it.label}</button>)}
    </div>, document.body);
}

/** ⋯ with a menu. */
export function MoreMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  return (
    <>
      <button type="button" className="pj-ic" aria-label={label} aria-haspopup="menu" aria-expanded={!!at}
        onClick={(e) => setAt(at ? null : e.currentTarget.getBoundingClientRect())}><Ellipsis size={15} aria-hidden /></button>
      {at ? <Menu at={at} items={items} onClose={() => setAt(null)} /> : null}
    </>
  );
}

/** A view's thumbnail: a sketch of its kind, never the view itself (a big one would fill the pane). */
export function ViewThumb({ kind }: { kind?: string }) {
  const k = kind ?? "";
  let g: ReactNode;
  if (k === "chart") g = <><polyline points="4,30 14,22 22,25 32,14 42,17 52,7" fill="none" strokeWidth="1.6" /><line x1="4" y1="33" x2="54" y2="33" strokeWidth="1" opacity=".4" /></>;
  else if (k === "table") g = <>{[8, 15, 22, 29].map((y) => <line key={y} x1="5" y1={y} x2="53" y2={y} strokeWidth={y === 8 ? 2.4 : 1.2} opacity={y === 8 ? 0.9 : 0.5} />)}<line x1="22" y1="5" x2="22" y2="32" strokeWidth="1" opacity=".35" /></>;
  else if (k === "kanban") g = <>{[5, 22, 39].map((x, i) => <g key={x}><rect x={x} y="5" width="14" height="4" rx="1" opacity=".9" />{Array.from({ length: 3 - i }, (_, j) => <rect key={j} x={x} y={12 + j * 7} width="14" height="5" rx="1" opacity=".45" />)}</g>)}</>;
  else if (k === "stats") g = <>{[5, 23, 41].map((x) => <g key={x}><rect x={x} y="8" width="13" height="4" rx="1" opacity=".45" /><rect x={x} y="15" width="10" height="9" rx="1" opacity=".9" /></g>)}</>;
  else if (k === "diagram") g = <><rect x="4" y="14" width="12" height="9" rx="2" fill="none" strokeWidth="1.4" /><rect x="24" y="5" width="12" height="9" rx="2" fill="none" strokeWidth="1.4" /><rect x="24" y="24" width="12" height="9" rx="2" fill="none" strokeWidth="1.4" /><rect x="43" y="14" width="12" height="9" rx="2" fill="none" strokeWidth="1.4" /><path d="M16 18 L24 10 M16 19 L24 28 M36 10 L43 18 M36 28 L43 19" fill="none" strokeWidth="1" opacity=".6" /></>;
  else if (k === "diff") g = <>{[8, 14, 20, 26].map((y, i) => <rect key={y} x="5" y={y} width={[40, 30, 44, 24][i]} height="3.5" rx="1" opacity={i === 1 ? 0.9 : 0.45} data-d={i === 1 ? "del" : i === 2 ? "add" : undefined} />)}</>;
  else g = <rect x="6" y="6" width="46" height="26" rx="3" fill="none" strokeWidth="1.2" opacity=".6" />;
  return <svg className="pj-thumb" data-kind={k} viewBox="0 0 58 38" aria-hidden>{g}</svg>;
}

/** A design board's thumbnail: a page sketched. */
export function BoardThumb() {
  return (
    <svg className="pj-thumb" viewBox="0 0 58 38" aria-hidden>
      <rect x="4" y="4" width="50" height="30" rx="2" fill="none" strokeWidth="1" opacity=".5" />
      <rect x="9" y="9" width="16" height="2.5" rx="1" opacity=".9" />
      <rect x="9" y="15" width="40" height="7" rx="1" opacity=".35" />
      <rect x="9" y="25" width="18" height="4" rx="1" opacity=".35" /><rect x="31" y="25" width="18" height="4" rx="1" opacity=".35" />
    </svg>
  );
}
