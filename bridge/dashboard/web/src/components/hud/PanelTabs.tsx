/* Tabs inside a right-rail panel (FILES' views, DOCS' kinds): the Main area's
 * Tab strip (TabStrip.tsx) made small — one line, an icon and a word, a count
 * when there is one — in the same three looks, which follow the strip's
 * (Settings ▸ Appearance ▸ TAB STRIP, set on <html> as data-strip by App):
 * Joined gives the picked tab the panel body's surface and no line under it,
 * Cards sets each tab on a card with the picked one lit, Bare is type over an
 * accent line. Drawn in index.css (.ptabs) from theme tokens.
 *
 * A row of real tabs (role tablist), arrow keys moving between them; the strip
 * scrolls sideways when the panel is too narrow for all of them. */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

export type PanelTab<K extends string> = { id: K; label: string; icon?: ReactNode; count?: number; title?: string };

export function PanelTabs<K extends string>({ tabs, value, onPick, label }: {
  tabs: PanelTab<K>[]; value: K; onPick: (id: K) => void; label: string;
}) {
  // The picked tab stays in view when the row scrolls; only the row moves.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const r = row.current, el = r?.querySelector<HTMLElement>("[data-on]");
    if (!r || !el) return;
    const left = el.offsetLeft - r.offsetLeft, right = left + el.offsetWidth;
    if (left < r.scrollLeft) r.scrollLeft = left - 8;
    else if (right > r.scrollLeft + r.clientWidth) r.scrollLeft = right - r.clientWidth + 8;
  }, [value]);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((t) => t.id === value);
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (to === null || !tabs.length) return;
    e.preventDefault();
    const t = tabs[(to + tabs.length) % tabs.length];
    onPick(t.id);
    e.currentTarget.querySelector<HTMLElement>(`[data-ptab="${t.id}"]`)?.focus();
  };
  return (
    <div ref={row} className="ptabs" role="tablist" aria-label={label} onKeyDown={key}>
      {tabs.map((t) => {
        const on = t.id === value;
        return (
          <button key={t.id} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} data-ptab={t.id}
            className="ptab" data-on={on || undefined} title={t.title ?? t.label}
            onClick={() => onPick(t.id)}
            // A press picks the tab before the click lands, as the Main area's tabs do.
            onMouseDown={(e) => { if (e.button === 0) onPick(t.id); }}>
            {t.icon && <span className="ptab-ic" aria-hidden>{t.icon}</span>}
            <span className="ptab-t">{t.label}</span>
            {t.count != null && t.count > 0 && <span className="ptab-n">{t.count > 999 ? "999+" : t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
