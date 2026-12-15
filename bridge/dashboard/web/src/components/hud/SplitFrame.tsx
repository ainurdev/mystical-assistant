/* The chrome of a split tab (lib/splits), drawn over the Main area's box: each
 * pane's title bar (its icon and name on one line, × at the right), the bars
 * between panes, and the live preview of where a drag would land. The panes'
 * contents are not in here: App places them (the chat, ItemPanes, ChatPanes)
 * into the boxes this frame leaves under the title bars, from the same layout,
 * so nothing remounts when the layout changes.
 *
 * - A title bar's press-and-drag moves the pane: onto another pane splits it on
 *   the side nearest the pointer (the preview shows that half), onto the Tab
 *   strip takes it out into a tab of its own. Esc cancels.
 * - Double-click a title bar folds the pane to its title bar, or unfolds it to
 *   half of the neighbour that took its space.
 * - A bar drags to resize the two panes on either side, live; it lands in the
 *   tab on release. A double-click shares the two evenly again.
 * - × closes the pane (the last one closes the tab).
 * - A pane holding tabs (lib/splits `tabs`: the files pane, or anything added as a tab of
 *   it) draws them in its title bar instead of one name: a press shows that tab, its ×
 *   closes it (the pane's next tab shows), and a drag moves that one tab like a pane.
 * - A tab or pane dropped on a pane's title bar joins that pane's tabs where it lands (a
 *   tab dropped in its own pane's bar reorders it); the bar shows where with a line. A tab
 *   from the strip, or a file, commit, change or chat from a sidebar, lands the same way
 *   (App reads where through tabLandAt).
 * - A title bar keeps its element while its pane shows another of its tabs (keyed by its first
 *   tab), so pressing a tab behind and dragging it doesn't lose the drag to a remount.
 * Pointer events throughout (WebKitGTK carries no HTML5 drag and drop). */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { middleClose } from "../../lib/middleclose";
import { hit, type BarAt, type PaneAt, type Rect, type Side } from "../../lib/splits";

export type PaneLabel = { name: string; icon: ReactNode; hint?: string };

const DRAG_PX = 5;

export type TabLand = { pane: string; index: number; rect: Rect };

/** Over a pane's title bar (inside `stage`): which pane, and before which of its tabs (by the
 *  tabs' middles), with the line that shows it, in `stage`'s coordinates. */
export function tabLandAt(stage: HTMLElement | null, cx: number, cy: number): TabLand | null {
  const title = document.elementsFromPoint(cx, cy)
    .map((el) => el.closest<HTMLElement>(".sp-title")).find((el): el is HTMLElement => !!el && !!stage?.contains(el));
  if (!stage || !title || title.dataset.tall !== undefined || !title.dataset.pane) return null;
  const sr = stage.getBoundingClientRect(), tr = title.getBoundingClientRect();
  const tabs = [...title.querySelectorAll<HTMLElement>(".sp-tab")].map((t) => t.getBoundingClientRect());
  if (!tabs.length) return { pane: title.dataset.pane, index: 1, rect: { x: tr.left - sr.left, y: tr.top - sr.top, w: tr.width, h: tr.height } };
  const i = tabs.findIndex((r) => cx < r.left + r.width / 2);
  const index = i < 0 ? tabs.length : i;
  const x = (i < 0 ? tabs[tabs.length - 1].right : tabs[i].left) - sr.left;
  return { pane: title.dataset.pane, index, rect: { x: x - 1, y: tr.top - sr.top, w: 3, h: tr.height } };
}

export function SplitFrame({ panes, bars, focus, labelOf, preview, onFocus, onClose, onFold, onMove, onTab, onDetach, onResize, onEven, stripBottom }: {
  panes: PaneAt[];
  bars: BarAt[];
  /** The pane you're working in: its title bar is lit. */
  focus: string | null;
  labelOf: (id: string) => PaneLabel;
  /** Where a tab dragged from the strip would land (App computes it from the strip's drag). */
  preview: Rect | null;
  onFocus: (id: string) => void;
  onClose: (id: string) => void;
  onFold: (id: string) => void;
  onMove: (id: string, target: string, side: Side) => void;
  /** `id` dropped on pane `target`'s title bar: one of its tabs, before its tab at `index`. */
  onTab: (id: string, target: string, index: number) => void;
  onDetach: (id: string) => void;
  /** A bar dragged by `delta` px of its split's length (live while dragging; `done` on release). */
  onResize: (bar: BarAt, delta: number, done: boolean) => void;
  onEven: (bar: BarAt) => void;
  /** The strip's bottom edge in stage coordinates (negative: above the stage): a pane dropped above it leaves the tab. */
  stripBottom: number;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; on: boolean; out: boolean; land: ReturnType<typeof hit>; tab: TabLand | null } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;

  // Esc drops a pane drag where it started.
  useEffect(() => {
    if (!drag?.on) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setDrag(null); } };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [drag?.on]);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const tabLand = (ev: { clientX: number; clientY: number }) => tabLandAt(stage.current, ev.clientX, ev.clientY);

  const startPane = (e: RPointerEvent<HTMLDivElement>, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".sp-x")) return;
    onFocus(id);
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const p0 = local(e);
    setDrag({ id, x: p0.x, y: p0.y, on: false, out: false, land: null, tab: null });
    const move = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const p = local(ev);
      if (!d.on && Math.hypot(p.x - p0.x, p.y - p0.y) < DRAG_PX) return;
      const out = p.y < stripBottom + 4 && p.y > stripBottom - 60;
      const tab = out ? null : tabLand(ev);
      setDrag({ ...d, x: p.x, y: p.y, on: true, out, tab, land: out || tab ? null : hit(panes, p.x, p.y, id) });
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("lostpointercapture", up);
      const d = dragRef.current;
      setDrag(null);
      if (!d?.on) return;
      if (d.out) onDetach(id);
      else if (d.tab) onTab(id, d.tab.pane, d.tab.index);
      else if (d.land) onMove(id, d.land.id, d.land.side);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", up);
  };

  const startBar = (e: RPointerEvent<HTMLDivElement>, b: BarAt) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const p0 = b.dir === "row" ? e.clientX : e.clientY;
    let last = 0;
    document.documentElement.dataset.splitting = b.dir;
    const move = (ev: PointerEvent) => { last = (b.dir === "row" ? ev.clientX : ev.clientY) - p0; onResize(b, last, false); };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("lostpointercapture", up);
      delete document.documentElement.dataset.splitting;
      onResize(b, last, true);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", up);
  };

  const shown = drag?.on ? (drag.tab?.rect ?? drag.land?.preview ?? null) : preview;
  return (
    <div ref={stage} className="sp-stage" data-dragging={drag?.on || undefined}>
      {panes.map((p) => {
        const l = labelOf(p.id);
        const tall = p.folded && p.dir === "row";
        return (
          <div key={p.tabs[0] ?? p.id} className="sp-title" data-pane={p.id} data-focus={p.id === focus || undefined} data-folded={p.folded || undefined} data-tall={tall || undefined}
            data-dragged={drag?.on && drag.id === p.id ? "" : undefined}
            style={{ left: p.x, top: p.y, width: p.w, height: tall ? p.h : undefined }}
            title={`${l.hint ?? l.name}\nDrag to move · double-click to ${p.folded ? "unfold" : "fold"}`}
            onPointerDown={(e) => startPane(e, p.id)}
            onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest(".sp-x")) onFold(p.id); }}>
            {(p.tabs.length > 1 || p.dock) && !tall ? (
              <div className="sp-tabs" role="tablist" aria-label={p.dock ? "Files" : "Tabs in this pane"}>
                {p.tabs.map((id) => {
                  const t = labelOf(id);
                  return (
                    <div key={id} className="sp-tab" role="tab" aria-selected={id === p.id} data-on={id === p.id || undefined}
                      title={`${t.hint ?? t.name}\nDrag to move`}
                      onPointerDown={(e) => { e.stopPropagation(); startPane(e, id); }}
                      {...middleClose(() => onClose(id))}>
                      <span className="sp-ic" aria-hidden>{t.icon}</span>
                      <span className="sp-name">{t.name}</span>
                      <button type="button" className="sp-x" title="Close this tab" aria-label={`Close ${t.name}`}
                        onClick={(e) => { e.stopPropagation(); onClose(id); }}><X size={12} strokeWidth={2.2} /></button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                <span className="sp-ic" aria-hidden>{l.icon}</span>
                <span className="sp-name">{l.name}</span>
                <button type="button" className="sp-x" title="Close this pane" aria-label={`Close ${l.name}`}
                  onClick={(e) => { e.stopPropagation(); onClose(p.id); }}><X size={13} strokeWidth={2.2} /></button>
              </>
            )}
          </div>
        );
      })}
      {bars.map((b) => (
        <div key={`${b.path.join(".")}:${b.i}`} className="sp-bar" data-dir={b.dir} role="separator"
          aria-orientation={b.dir === "row" ? "vertical" : "horizontal"} title="Drag to resize · double-click to share evenly"
          style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
          onPointerDown={(e) => startBar(e, b)} onDoubleClick={() => onEven(b)} />
      ))}
      {shown ? <div className="sp-drop" style={{ left: shown.x, top: shown.y, width: shown.w, height: shown.h }} /> : null}
      {drag?.on && drag.out ? <div className="sp-drop sp-drop-out" style={{ left: 0, right: 0, top: stripBottom - 36, height: 32 }}><span className="caps">New tab</span></div> : null}
      {drag?.on ? <div className="sp-ghost" style={{ left: drag.x + 12, top: drag.y + 10 }}>{labelOf(drag.id).name}</div> : null}
    </div>
  );
}
