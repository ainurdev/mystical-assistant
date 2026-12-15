import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { leaves, tabSummary, treeOf } from "../../lib/splits";
import { isItem } from "../../lib/itemtabs";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { main } from "../../lib/queries";
import { peekOf } from "../../lib/tabpeek";
import type { SessionBrief } from "../../api";
import { edgeScroll, groupSlot, listStep, scrollToShow, slotAt, wheelSideways, type Tab } from "../../lib/maintabs";
import type { StateView } from "../../lib/lanes";
import { modelName } from "../../models";
import { keyAttrs, SHORTCUTS } from "../../lib/shortcuts";
import { projectName } from "../../lib/surfaces";
import { ProjectTile } from "../ui/ProjectTile";
import { middleClose } from "../../lib/middleclose";
import { ModeIcon } from "../ui/ModeIcon";
import { PERMS } from "../Composer";

/** The Main area's Tab strip (lib/maintabs.ts has its rules, ADR 0008 where
 *  it's kept): one tab per open session, + at the end for a new session in the
 *  open tab's project.
 *
 *  It comes in three looks, Settings ▸ Appearance (HudSettings.strip), set as
 *  `data-look` on the Main area and drawn entirely in index.css from the
 *  theme's tokens: Joined (the default) gives the open tab the chat box's own
 *  surface and no line under it, so the two are one shape; Cards sets each tab
 *  on a card of its own, the open one lit with the accent; Bare is type and the
 *  ring only, the open tab bright over an accent line on the box's edge. The
 *  markup is the same for all three. Sizes ride the type scale (--t*, --fsu),
 *  so the strip grows with BASE FONT SIZE; when the tabs don't fit it scrolls
 *  sideways, each tab keeping its width, and a vertical wheel over it scrolls
 *  it sideways too (a trackpad's swipe already does). + and ⌄ stay at the
 *  strip's end while the tabs scroll; ⌄ lists every tab (TabList, below),
 *  pinned first as the strip holds them, the open one marked. Whenever the
 *  open tab changes (a click, the sidebar, the list, a shortcut) the strip
 *  scrolls it into view, and so does picking it from the list when it is
 *  already open.
 *
 *  A tab drags into a new place (`useTabDrag`, below): pointer events, not
 *  HTML5 drag-and-drop, which WebKitGTK (the Linux window) doesn't carry
 *  through. A press only becomes a drag past DRAG_PX, so a click, × and a
 *  middle-click stay what they were. A bar in the accent marks the gap it will
 *  land in, kept inside its group (pinned among pinned: lib/maintabs
 *  groupSlot); near either end of an overflowing strip the strip scrolls on
 *  under it. The drop is one changeTabs op, so the new order shows at once and
 *  is saved behind it; Esc or a lost pointer puts the tab back.
 *
 *  A right-click opens the tab's own menu (App's ctxItems, type "tab"): Pin or
 *  Unpin, Close, Close others, Close to the right, Close all tabs. Pinned tabs
 *  lead the strip and carry a pin before their title; a middle-click closes.
 *
 *  The logo wears the session's state as a ring, by the sidebar row's own rule
 *  (lib/lanes, `viewOf`): amber needs you, green breathing works, purple
 *  waits, blue parked, the accent finished-not-opened; idle has none. Its
 *  hover gives the row's words. The badge on its corner is the session's
 *  effective permission mode and line 2 its effective model, both as the
 *  composer would show them for it (`picksOf`, App's runPicks): the project
 *  name gives way when space is short, the model never does.
 *
 *  Resting the pointer on a tab other than the open one shows its hover card
 *  (TabPeek, below): its state, the last thing you asked it and the last few
 *  things it did, kept live while the card is up. Moving along the strip with a
 *  card up swaps it at once, as a browser's tab cards do; a press, a drag or a
 *  scroll puts it away. It stands in for the tab's tooltip, which the open tab keeps.
 *
 *  A tab whose session isn't in the list yet (a first paint before the bridge
 *  answers, a session made in another window a poll ago) draws what this
 *  browser last saw of it, kept beside the strip's own copy. */
const LABELS_KEY = "hud-tabs-labels";
type Label = { title: string | null; project: string; model?: string | null; perm?: string };
let labels: Record<string, Label> = (() => {
  try { return JSON.parse(localStorage.getItem(LABELS_KEY) || "{}") as Record<string, Label>; } catch { return {}; }
})();

/** A tab that isn't a session (a file, a document: lib/itemtabs), as App draws it. */
export type ItemView = { name: string; sub: string; icon: React.ReactNode; hint: string };

export function TabStrip({ tabs, open, briefOf, viewOf, picksOf, onShow, onClose, onMove, onNew, keep, itemView, split }: {
  tabs: Tab[];
  /** The tab this window shows, or null (the new-session screen, a session shown loose). */
  open: string | null;
  briefOf: (id: string) => SessionBrief | undefined;
  /** The session's state, as its sidebar row resolves it (lib/lanes rowView). */
  viewOf: (s: SessionBrief) => StateView;
  /** Its effective model (as the model chip names it) and permission mode. */
  picksOf: (s: SessionBrief) => { model: string; perm: string };
  onShow: (id: string) => void;
  onClose: (id: string) => void;
  /** Drop tab `id` before tab `before` (null: the end), inside its group. */
  onMove: (id: string, before: string | null) => void;
  onNew: () => void;
  /** Write what each tab says to this browser's copy (off for a driven page). */
  keep: boolean;
  /** A file or document tab's look, or null for a session's. */
  itemView?: (id: string) => ItemView | null;
  /** A tab dragged down into the Main area splits the tab there (App). */
  split?: SplitDrop;
}) {
  const row = useRef<HTMLDivElement>(null);
  const listBtn = useRef<HTMLButtonElement>(null);
  const [list, setList] = useState(false);
  // Picking the open tab from the list changes nothing else, so it nudges the scroll.
  const [nudge, setNudge] = useState(0);
  const { drop, dragAttrs, dropped, swallow } = useTabDrag(row, tabs, onMove, split);
  const [peek, setPeek] = useState<{ id: string; el: HTMLElement } | null>(null);
  const peekT = useRef(0);
  const unpeek = () => { window.clearTimeout(peekT.current); setPeek(null); };
  const peekAt = (id: string, el: HTMLElement) => {
    window.clearTimeout(peekT.current);
    if (id === open || drop || itemView?.(id)) return setPeek(null);
    if (peek) setPeek({ id, el });
    else peekT.current = window.setTimeout(() => setPeek({ id, el }), PEEK_MS);
  };
  useEffect(() => () => window.clearTimeout(peekT.current), []);
  // A drag, or the tab becoming the open one, puts the card away.
  useEffect(() => { if (drop || (peek && peek.id === open)) unpeek(); }, [drop, open]);  // eslint-disable-line react-hooks/exhaustive-deps
  const shown: Shown[] = tabs.map((t) => {
    // A tab holding several panes (lib/splits) speaks for the chat it leads with, or says how many chats.
    const ids = t.split ? leaves(treeOf(t)) : [];
    const group = ids.length > 1 ? tabSummary(ids.map((id) => ({ id, chat: !isItem(id), project: briefOf(id)?.project, parent: briefOf(id)?.parent_session }))) : undefined;
    const lead = group?.lead ?? t.session;
    const item = itemView?.(lead);
    if (item) return { tab: t, view: undefined, label: undefined, item, group };
    const b = briefOf(lead);
    const picks = b && picksOf(b);
    return { tab: t, view: b && viewOf(b), group,
             label: b ? { title: b.title, project: b.project, model: picks!.model, perm: picks!.perm } : labels[lead] };
  });

  // What each tab says, for the next first paint; only the tabs still open.
  const sig = shown.map((s) => `${s.tab.session}:${s.label?.title}:${s.label?.project}:${s.label?.model}:${s.label?.perm}`).join("|");
  useEffect(() => {
    if (!keep) return;
    labels = Object.fromEntries(shown.filter((s) => s.label && !s.item).map((s) => [s.tab.session, s.label!]));
    try { localStorage.setItem(LABELS_KEY, JSON.stringify(labels)); } catch { /* private mode */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `sig` is what they say
  }, [sig, keep]);

  // The open tab scrolls into view whenever it changes, or the tabs around it
  // do. Only the strip scrolls: scrollIntoView would move the page's own boxes too.
  const order = tabs.map((t) => t.session + (t.pinned ? "*" : "")).join(" ");
  useLayoutEffect(() => {
    const r = row.current, el = r?.querySelector<HTMLElement>("[data-open]");
    if (!r || !el) return;
    // A drop leaves the strip where it was dragged to, the open tab in view or not.
    if (dropped.current) { dropped.current = false; return; }
    const left = el.offsetLeft - r.offsetLeft;
    const to = scrollToShow(r.scrollLeft, r.clientWidth, left, el.offsetWidth);
    if (to !== r.scrollLeft) r.scrollLeft = to;
  }, [open, order, nudge]);
  // And when the strip changes width (a side column folding or settling, the
  // window resized), which leaves the scroll where the old width put it.
  useEffect(() => {
    const r = row.current;
    if (!r || typeof ResizeObserver === "undefined") return;
    let w = r.clientWidth;
    const ro = new ResizeObserver(() => { if (r.clientWidth !== w) { w = r.clientWidth; setNudge((n) => n + 1); } });
    ro.observe(r);
    return () => ro.disconnect();
  }, []);

  // A mouse wheel turns vertically; over the strip it scrolls the tabs sideways.
  // Native, because React's wheel listener is passive and can't keep the turn.
  useEffect(() => {
    const r = row.current;
    if (!r) return;
    const wheel = (e: WheelEvent) => {
      if (r.scrollWidth <= r.clientWidth || e.ctrlKey) return;
      const by = wheelSideways(e.deltaX, e.deltaY, e.deltaMode, r.clientWidth);
      if (by === null) return;
      e.preventDefault();
      r.scrollLeft += by;
    };
    r.addEventListener("wheel", wheel, { passive: false });
    return () => r.removeEventListener("wheel", wheel);
  }, []);

  return (
    // A middle press anywhere on the strip would start the page's autoscroll,
    // and on Linux its release pastes the primary selection into whatever has
    // focus (the composer, usually). The paste rides the release, which a
    // stopped mousedown doesn't stop, so both are stopped. A tab's auxclick still closes it.
    <div className="mtabs" role="tablist" aria-label="Open sessions" data-dragging={drop ? "" : undefined}
      onMouseDown={(e) => { stopMiddle(e); unpeek(); }} onMouseUp={stopMiddle}>
      <div className="mtabs-row" ref={row}>
        {shown.map(({ tab, label, view, item, group }, n) => {
          const on = tab.session === open;
          const mark = drop && (drop.slot === n ? "before" : drop.slot === tabs.length && n === tabs.length - 1 ? "after" : undefined);
          const chats = group?.title === "chats";
          const more = group?.more ? `+ ${group.more} more` : "";
          const title = chats ? `${group!.chats} chats` : item?.name ?? (label?.title || "untitled session");
          const proj = chats ? group!.projects.map(projectName).join(" · ") : item ? item.sub : label ? projectName(label.project) : "";
          const model = group ? more : !item && label?.model ? modelName(label.model) : "";
          return (
            <div key={tab.session} className="mtab" data-item={item ? "" : undefined} role="tab" aria-selected={on} data-open={on || undefined}
              data-butler={!item && !group && briefOf(tab.session)?.butler ? "" : undefined}
              data-ctx-type="tab" data-ctx-id={tab.session} data-ctx-label={title} data-pinned={tab.pinned || undefined}
              title={item ? item.hint : on ? [tab.pinned && "Pinned", title, proj, model].filter(Boolean).join(" · ") : undefined}
              onMouseEnter={(e) => peekAt(tab.session, e.currentTarget)} onMouseLeave={unpeek}
              tabIndex={on ? 0 : -1} data-drag={drop?.id === tab.session || undefined} data-drop={mark || undefined}
              {...dragAttrs(tab.session)}
              onClick={() => { if (!swallow()) onShow(tab.session); }}
              // A middle-click closes, as in a browser, without pasting (lib/middleclose).
              {...middleClose(() => onClose(tab.session))}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onShow(tab.session); } }}>
              {/* Its own element, not the tab's ::after: Joined's open tab wears both pseudos as its feet. */}
              {mark && <i className="mtab-drop" data-at={mark} aria-hidden />}
              {chats && group!.projects.length > 1
                ? <span className="mtab-logo mtab-logo2" aria-hidden>{group!.projects.map((p) => <ProjectTile key={p} project={p} />)}</span>
                : item ? <span className="mtab-logo mtab-ilogo" aria-hidden>{item.icon}</span> : <TabLogo label={label} view={view} />}
              <span className="mtab-lines">
                <span className="mtab-t1">
                  {tab.pinned && <PinMark />}
                  {title}
                </span>
                <span className="mtab-t2">
                  <span className="mtab-pj">{proj}</span>
                  {model && <span className="mtab-md">&nbsp;· {model}</span>}
                </span>
              </span>
              <button type="button" className="mtab-x" aria-label={`Close ${title}`} title="Close tab"
                onClick={(e) => { e.stopPropagation(); onClose(tab.session); }}>×</button>
            </div>
          );
        })}
      </div>
      <button type="button" className="mtabs-new" aria-label="New session in a new tab" title="New session" {...keyAttrs(SHORTCUTS.newSession.keys)} onClick={onNew}>+</button>
      <button type="button" ref={listBtn} className="mtabs-list" aria-label="List every tab" title="Every tab"
        aria-haspopup="listbox" aria-expanded={list} data-on={list || undefined} onClick={() => setList((v) => !v)}>
        <svg viewBox="0 0 16 16" aria-hidden><path d="M4 6.5l4 4 4-4" /></svg>
      </button>
      {peek && (() => {
        const s = shown.find((x) => x.tab.session === peek.id);
        return s && <TabPeek key={peek.id} id={peek.id} at={peek.el} label={s.label} view={s.view} pinned={s.tab.pinned} onGone={unpeek} />;
      })()}
      {list && <TabList shown={shown} open={open} at={listBtn.current}
        onPick={(id) => { setList(false); onShow(id); setNudge((n) => n + 1); }}
        onClose={(back) => { setList(false); if (back) listBtn.current?.focus(); }} />}
    </div>
  );
}

/** A tab dragged down off the strip into the Main area (App, lib/splits): `hover`
 *  draws where it would land and says whether it can land there, `drop` lands it. */
export type SplitDrop = {
  hover: (id: string, x: number, y: number) => boolean;
  drop: (id: string, x: number, y: number) => void;
  leave: () => void;
};

/** How far a press moves, in px, before it is a drag and not a click. */
const DRAG_PX = 5;

/** Dragging a tab into order. `drop` is the tab being dragged and the gap
 *  (slot, lib/maintabs) it would land in, or null; `dragAttrs` goes on each tab.
 *  `dropped.current` is set by a drop so the strip doesn't scroll the open tab
 *  back into view over it; `swallow()` eats the click a drag ends in. */
function useTabDrag(row: React.RefObject<HTMLDivElement | null>, tabs: Tab[], onMove: (id: string, before: string | null) => void, split?: SplitDrop) {
  type Drag = { id: string; pid: number; x0: number; y0: number; x: number; y: number; on: boolean; off: boolean; raf: number; away: boolean };
  const drag = useRef<Drag | null>(null);
  // `away`: the pointer left the strip for the Main area, where the drop splits a tab (SplitDrop).
  const [drop, setDrop] = useState<{ id: string; slot: number; away?: boolean } | null>(null);
  const live = useRef({ tabs, onMove, split });
  live.current = { tabs, onMove, split };
  const eat = useRef(false);
  const dropped = useRef(false);
  const swallow = () => { const was = eat.current; eat.current = false; return was; };

  // The gap under the pointer, by the tabs' midpoints as they stand on screen now.
  const slotOf = (d: Drag): number => {
    const els = row.current?.querySelectorAll<HTMLElement>(".mtab") ?? [];
    const mids = [...els].map((el) => { const b = el.getBoundingClientRect(); return b.left + b.width / 2; });
    return groupSlot(live.current.tabs, d.id, slotAt(mids, d.x));
  };
  // Below the strip, the Main area takes the drop (a split) and draws where it would land.
  const below = (d: Drag) => {
    const b = row.current?.getBoundingClientRect();
    return !!b && d.y > b.bottom + 6;
  };
  const show = (d: Drag) => {
    d.away = below(d) && !!live.current.split?.hover(d.id, d.x, d.y);
    if (!d.away) live.current.split?.leave();
    setDrop((was) => {
      const slot = d.away ? -1 : slotOf(d);
      return was && was.id === d.id && was.slot === slot ? was : { id: d.id, slot, away: d.away };
    });
  };
  const end = (d: Drag) => {
    cancelAnimationFrame(d.raf);
    drag.current = null;
    setDrop(null);
    live.current.split?.leave();
    // The click a drag ends in (if the browser sends one) isn't a click; none comes after a moment.
    eat.current = true;
    setTimeout(() => { eat.current = false; }, 0);
  };

  // Near either end of an overflowing strip, the strip scrolls on under the pointer.
  const tick = (d: Drag) => {
    const r = row.current;
    if (drag.current !== d || !r) return;
    if (r.scrollWidth > r.clientWidth) {
      const b = r.getBoundingClientRect();
      const by = edgeScroll(d.x, b.left, b.right, 56, 14);
      const was = r.scrollLeft;
      if (by) { r.scrollLeft += by; if (r.scrollLeft !== was) show(d); }
    }
    d.raf = requestAnimationFrame(() => tick(d));
  };

  // Esc puts the tab back.
  const dragging = drop !== null;
  useEffect(() => {
    if (!dragging) return;
    const key = (e: KeyboardEvent) => {
      const d = drag.current;
      if (e.key !== "Escape" || !d) return;
      e.preventDefault(); e.stopPropagation();
      d.off = true; cancelAnimationFrame(d.raf); setDrop(null); live.current.split?.leave();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [dragging]);

  const dragAttrs = (id: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || e.pointerType === "touch" || (e.target as Element).closest(".mtab-x")) return;
      drag.current = { id, pid: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false, off: false, raf: 0, away: false };
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || d.pid !== e.pointerId || d.off) return;
      d.x = e.clientX; d.y = e.clientY;
      if (!d.on) {
        if (Math.hypot(d.x - d.x0, d.y - d.y0) < DRAG_PX) return;
        d.on = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        d.raf = requestAnimationFrame(() => tick(d));
      }
      show(d);
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || d.pid !== e.pointerId) return;
      if (!d.on) { drag.current = null; return; }
      d.x = e.clientX; d.y = e.clientY;
      const away = below(d);
      const slot = away ? -1 : slotOf(d);
      const { tabs: now, onMove: move, split: sp } = live.current;
      end(d);
      if (d.off) return;
      dropped.current = true;
      if (away) { sp?.drop(d.id, d.x, d.y); return; }
      move(d.id, now[slot]?.session ?? null);
    },
    onPointerCancel: () => { const d = drag.current; if (d) { if (d.on) end(d); else drag.current = null; } },
  });

  return { drop, dragAttrs, dropped, swallow };
}

/** How long the pointer rests on a tab before its card shows. */
const PEEK_MS = 450;

/** A tab's hover card: what the tab says, its state in words, then the last
 *  thing you asked and the last few things the session did (lib/tabpeek), read
 *  from the tail of its transcript every poll while the card is up. Under the
 *  tab, kept inside the window, in <body> for the reason TabList is; it takes
 *  no pointer, so the strip under it stays the strip. */
function TabPeek({ id, at, label, view, pinned, onGone }: {
  id: string; at: HTMLElement; label: Label | undefined; view: StateView | undefined; pinned: boolean; onGone: () => void;
}) {
  const q = useQuery(main.session({ id, tail: 1 }));
  const p = peekOf(q.data);
  // Only a scroll that moves the tab puts it away: the open chat scrolling as it streams doesn't.
  useEffect(() => {
    const scroll = (e: Event) => { if (e.target instanceof Node && e.target.contains(at)) onGone(); };
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", onGone);
    window.addEventListener("blur", onGone);
    return () => { window.removeEventListener("scroll", scroll, true); window.removeEventListener("resize", onGone); window.removeEventListener("blur", onGone); };
  }, [at, onGone]);
  const r = at.getBoundingClientRect();
  const title = label?.title || "untitled session";
  const proj = label ? projectName(label.project) : "";
  const model = label?.model ? modelName(label.model) : "";
  return createPortal(
    <div className="mtab-peek" role="tooltip"
      style={{ top: r.bottom + 6, left: `clamp(8px, ${Math.round(r.left)}px, calc(100vw - 8px - min(var(--peek-w), 100vw - 16px)))` }}>
      <div className="mtab-peek-hd">
        <TabLogo label={label} view={view} />
        <span className="mtab-lines">
          <span className="mtab-peek-t">{pinned && <PinMark />}{title}</span>
          <span className="mtab-t2">{[proj, model].filter(Boolean).join(" · ")}</span>
        </span>
      </div>
      {view && <div className="mtab-peek-st" style={{ ["--st" as string]: view.c }}><i />{view.t}</div>}
      {(p.prompt || p.lines.length > 0) && (
        <div className="mtab-peek-body">
          {p.prompt && <div className="mtab-peek-you"><b>you</b>{p.prompt}</div>}
          {p.lines.map((l, n) => (
            <div key={n} className="mtab-peek-ln" data-kind={l.kind} data-done={l.done || undefined}>
              {l.kind === "tool" && <span className="mtab-peek-mk" aria-hidden>›</span>}{l.text}
              {p.running && n === p.lines.length - 1 && <span className="mtab-peek-caret" aria-hidden />}
            </div>
          ))}
        </div>
      )}
      {!q.data && !q.isError && <div className="mtab-peek-body mtab-peek-wait">reading…</div>}
      {q.data && !p.prompt && <div className="mtab-peek-body mtab-peek-wait">nothing asked yet</div>}
    </div>,
    document.body,
  );
}

const stopMiddle = (e: React.MouseEvent) => { if (e.button === 1) e.preventDefault(); };

type Shown = { tab: Tab; view: StateView | undefined; label: Label | undefined; item?: ItemView; group?: ReturnType<typeof tabSummary> };

/** A tab's logo: the project's tile, its state as a ring (idle, live elsewhere
 *  and background tasks included, wears none) and its permission mode as a badge. */
function TabLogo({ label, view }: { label: Label | undefined; view: StateView | undefined }) {
  const mode = label?.perm ? PERMS.find((p) => p.id === label.perm) : undefined;
  const ring = view && view.lane !== "idle" ? view : undefined;
  return (
    <span className="mtab-logo" data-st={ring?.lane} title={view?.t}
      role={view || mode ? "img" : undefined} aria-label={[view?.t, mode && `${mode.label} mode`].filter(Boolean).join(", ") || undefined}
      style={ring ? { ["--ring" as string]: ring.c } : undefined}>
      {label ? <ProjectTile project={label.project} /> : <b className="ptile" aria-hidden />}
      {mode && <span className="mtab-mode" data-mode={mode.id} title={`${mode.label} mode — ${mode.hint}`}>
        <ModeIcon mode={mode.id} size="100%" />
      </span>}
    </span>
  );
}

const PinMark = () => (
  <svg className="mtab-pin" viewBox="0 0 16 16" role="img" aria-label="Pinned">
    <path d="M6 1.5h4M7 1.5v4.5L4.5 9h7L9 6V1.5M8 9v5.5" />
  </svg>
);

/** The ⌄ list: every tab in the strip's order (pinned first), the open one
 *  marked, on the surface the dashboard's other small menus wear (.rd-menu,
 *  chatread.css). It hangs under ⌄, right edges level, never past the window's
 *  left edge, and scrolls when it is taller than the window. Up and Down (Home, End) move, Enter picks, Esc
 *  closes back to ⌄; a click outside or Tab closes it. Rendered into <body>:
 *  the strip is a size container, which would hold a fixed box inside it. */
function TabList({ shown, open, at, onPick, onClose }: {
  shown: Shown[];
  open: string | null;
  at: HTMLElement | null;
  onPick: (id: string) => void;
  onClose: (back: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [i, setI] = useState(() => Math.max(0, shown.findIndex((s) => s.tab.session === open)));
  const cur = Math.min(i, shown.length - 1);
  useEffect(() => {
    const el = box.current?.querySelectorAll<HTMLElement>("[role=option]")[cur];
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest" });
  }, [cur]);
  useEffect(() => {
    const away = () => onClose(false);
    window.addEventListener("resize", away);
    window.addEventListener("blur", away);
    return () => { window.removeEventListener("resize", away); window.removeEventListener("blur", away); };
  }, [onClose]);

  const r = at?.getBoundingClientRect();
  const top = r ? r.bottom + 4 : 8;
  const right = r ? Math.max(8, window.innerWidth - r.right) : 8;
  return createPortal(
    <>
      <div className="mtabs-menu-back" onClick={() => onClose(false)} onContextMenu={(e) => { e.preventDefault(); onClose(false); }} />
      <div ref={box} className="rd-menu mtabs-menu mscroll" role="listbox" aria-label="Every tab"
        // Never wider than the room left of ⌄'s right edge: the narrow window's main area is.
        style={{ top, right, maxHeight: `calc(100vh - ${top + 8}px)`, maxWidth: r ? r.right - 8 : undefined }}
        onKeyDown={(e) => {
          const to = listStep(cur, shown.length, e.key);
          if (to !== null) { e.preventDefault(); setI(to); }
          else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (shown[cur]) onPick(shown[cur].tab.session); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(true); }
          else if (e.key === "Tab") { e.preventDefault(); onClose(true); }
        }}>
        {shown.map(({ tab, label, view, item }, n) => {
          const on = tab.session === open;
          const title = item?.name ?? (label?.title || "untitled session");
          const proj = item ? item.sub : label ? projectName(label.project) : "";
          const model = !item && label?.model ? modelName(label.model) : "";
          return (
            <div key={tab.session} role="option" aria-selected={on} data-open={on || undefined}
              tabIndex={n === cur ? 0 : -1} className="mtabs-item"
              onMouseMove={() => { if (n !== cur) setI(n); }} onClick={() => onPick(tab.session)}>
              {item ? <span className="mtab-logo mtab-ilogo" aria-hidden>{item.icon}</span> : <TabLogo label={label} view={view} />}
              <span className="mtab-lines">
                <span className="mtab-t1">{tab.pinned && <PinMark />}{title}</span>
                <span className="mtab-t2">
                  <span className="mtab-pj">{proj}</span>
                  {model && <span className="mtab-md">&nbsp;· {model}</span>}
                </span>
              </span>
              {on && <span className="mtabs-here">open</span>}
            </div>
          );
        })}
      </div>
    </>,
    document.body,
  );
}
