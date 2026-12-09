/* The Main area's Tab strip: every rule about which tabs are open, where a new
   one goes and which one comes forward, kept pure (no React, no window) so
   `npm run check` runs it under node: maintabs.check.ts.

   The strip is the bridge's (bridge/tabs.py, ADR 0008): one for the whole
   Install, kept in tabs.json, so a reload, ⟳ go-live or a bridge restart brings
   it back and every window shows the same one. Which tab a window *shows* is
   that window's own: its address, #/s/<id> (ADR 0006). lib/maintabsstore.ts is
   the window's half (the read, the localStorage copy, React); App calls the
   operations below.

   The bridge stores `{version, tabs: [{session, pinned}]}`, pinned tabs first,
   and takes a save only on the version it was read at. Every change here is an
   operation (a strip in, a strip out), so a save the bridge refuses with a 409
   is applied again to the strip that came back and sent again: two windows
   changing the strip at once both keep their change (`createStripStore`).
   Whole strips, not one route per operation: the rules live once, here, and
   the bridge only guards the shape.

   Why not per window (sessionStorage) or per browser (localStorage): the
   strip must survive anything a window can lose (a crash, a logout, the app
   quitting) and follow you between the app and a browser. ADR 0008 has the
   options weighed.

   Ticket 06 added moving (moveTab, by dragging). `pinned` was in the stored
   shape from the start, so pinning (05) needed no migration. */
import { nextFocus } from "./tabs.ts";
import { leaves, parseTree, pruneTab } from "./splits.ts";

const leavesOf = (split: unknown): string[] => leaves(parseTree(split));

/** `split`: the panes this tab holds side by side (lib/splits' tree, its own
 *  `session` among the leaves); none for a tab of one thing. */
export type Tab = { session: string; pinned: boolean; split?: unknown };
export type TabStrip = { version: number; tabs: Tab[] };
/** One change to the strip: the same change replays on a strip another window saved first. */
export type TabOp = (tabs: Tab[]) => Tab[];

const ids = (tabs: Tab[]) => tabs.map((t) => t.session);
export const hasTab = (tabs: Tab[], id: string) => tabs.some((t) => t.session === id);
const sameSplit = (a: unknown, b: unknown) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
export const sameTabs = (a: Tab[], b: Tab[]) =>
  a.length === b.length && a.every((t, i) => t.session === b[i].session && t.pinned === b[i].pinned && sameSplit(t.split, b[i].split));

/** The tab a session lives in: a Helper's chat opens in its session's tab. */
export const tabOf = (s: { id: string; parent_session?: string | null }): string => s.parent_session || s.id;

/** Open `id` right after the tab `after` (the one the window shows). A session
 *  that has a tab is brought forward and not moved: the strip comes back as it
 *  was. With no tab to follow (none open, or it has since closed), the new tab
 *  goes at the end. A new tab is never pinned, so it never lands among the
 *  pinned ones: after a pinned tab it is the first unpinned one. */
export function openTab(tabs: Tab[], id: string, after: string | null): Tab[] {
  if (hasTab(tabs, id)) return tabs;
  const i = after === null ? -1 : tabs.findIndex((t) => t.session === after);
  const at = i < 0 ? tabs.length : Math.max(i + 1, tabs.filter((t) => t.pinned).length);
  return [...tabs.slice(0, at), { session: id, pinned: false }, ...tabs.slice(at)];
}

/** Close one tab, pinned or not (a pinned tab closes only on its own, and this is that). */
export const closeTab = (tabs: Tab[], id: string): Tab[] => tabs.filter((t) => t.session !== id);

// ---- the tab menu: pin, unpin and the bulk closes (TabStrip's right-click) ----

/** Pin `id`: it moves to the end of the pinned tabs, so the pinned tabs keep
 *  the order you pinned them in. A pinned tab, or none, leaves the strip as it was. */
export function pinTab(tabs: Tab[], id: string): Tab[] {
  const tab = tabs.find((t) => t.session === id);
  if (!tab || tab.pinned) return tabs;
  const rest = tabs.filter((t) => t.session !== id);
  const at = rest.filter((t) => t.pinned).length;
  return [...rest.slice(0, at), { ...tab, pinned: true }, ...rest.slice(at)];
}

/** Unpin `id`: it becomes the first unpinned tab, which is where it already
 *  stands on screen when it was the last pinned one. */
export function unpinTab(tabs: Tab[], id: string): Tab[] {
  const tab = tabs.find((t) => t.session === id);
  if (!tab || !tab.pinned) return tabs;
  const rest = tabs.filter((t) => t.session !== id);
  const at = rest.filter((t) => t.pinned).length;
  return [...rest.slice(0, at), { ...tab, pinned: false }, ...rest.slice(at)];
}

/* The bulk closes. Each leaves every pinned tab open: a pinned tab closes only
 *  on its own (closeTab). Which tab comes forward when one takes the open tab is
 *  `forward`'s rule, the same as one close: the nearest surviving tab to its
 *  right, else the last surviving one, else the new-session screen. */
/** Close others: every unpinned tab but `id`. */
export const closeOthers = (tabs: Tab[], id: string): Tab[] => tabs.filter((t) => t.pinned || t.session === id);
/** Close to the right: every unpinned tab after `id`. */
export function closeRight(tabs: Tab[], id: string): Tab[] {
  const i = tabs.findIndex((t) => t.session === id);
  return i < 0 ? tabs : tabs.filter((t, j) => j <= i || t.pinned);
}
/** Close all tabs: every unpinned tab. */
export const closeAll = (tabs: Tab[]): Tab[] => tabs.filter((t) => t.pinned);

/** Drop every tab whose session is no longer live (archived, finished, deleted).
 *  A split loses only its gone panes, and goes when none is left that can name
 *  it (`canName`: not a helper). The bridge prunes too, on every read and save;
 *  this is the window's own copy of the rule, for a strip it hasn't heard back on yet. */
export const prune = (tabs: Tab[], live: (id: string) => boolean, canName: (id: string) => boolean = live): Tab[] => {
  const kept = tabs.flatMap((t) => pruneTab(t, live, canName) ?? []);
  return kept.length === tabs.length && kept.every((t, i) => t === tabs[i]) ? tabs : kept;
};

/** Which tab comes forward once `leaving` is gone from `tabs`, given what's
 *  left (`rest`): the nearest surviving tab to its right, else the last
 *  surviving one, else null, which means the new-session screen. For one close
 *  that is the right neighbour, else the left one. The editor's rule (lib/tabs
 *  nextFocus). */
export function forward(tabs: Tab[], leaving: string, rest: Tab[]): string | null {
  return nextFocus(ids(tabs), leaving, ids(rest));
}

/** A session with a place in the strip: not archived, done, abandoned or in the
 *  backlog (all four set the archive flag on the bridge; `lifecycle` says which). */
export const isLive = (s: { archived?: unknown; lifecycle?: unknown } | undefined): boolean =>
  !!s && !s.archived && !s.lifecycle;

/** Open the session on screen in its tab. A hidden one (an archived session
 *  opened from HISTORY) shows loose: the strip stays as it was, and un-archiving
 *  it later doesn't bring a tab back until you open it again. */
export const openShown = (tabs: Tab[], id: string, live: boolean, after: string | null): Tab[] =>
  live ? openTab(tabs, id, after) : tabs;

/** Where `#/` lands: the last tab this browser showed while it's still in the
 *  strip, else the first tab, else null: the new-session screen. */
export function landing(tabs: Tab[], last: string | null): string | null {
  if (last !== null && hasTab(tabs, last)) return last;
  return tabs[0]?.session ?? null;
}

// ---- the window's keys (lib/shortcuts: Ctrl+Tab, Ctrl+PgUp/PgDn, Ctrl+Shift+T) ----
// Each window keeps its own history and closed list (sessionStorage, through
// maintabsstore), so these take them in and hand them back: no storage here.

/** How many tabs a window remembers showing, and having closed. */
const KEEP = 20;

/** The tabs this window showed, newest first: `id` was just shown. */
export const noteShown = (seen: string[], id: string): string[] =>
  seen[0] === id ? seen : [id, ...seen.filter((x) => x !== id)].slice(0, KEEP);

/** Ctrl+Tab: the last tab this window showed before the open one (from a
 *  screen with no tab: the last it showed), while it is still in the strip.
 *  Pressed again it comes back, since the open tab is then the one before. */
export function lastTab(tabs: Tab[], seen: string[], open: string | null): string | null {
  return seen.find((id) => id !== open && hasTab(tabs, id)) ?? null;
}

/** Ctrl+PgUp (step -1) and Ctrl+PgDn (+1): the neighbour, round at the ends.
 *  With no tab open, PgDn starts at the first tab and PgUp at the last. */
export function neighbour(tabs: Tab[], open: string | null, step: 1 | -1): string | null {
  if (!tabs.length) return null;
  const i = open === null ? -1 : tabs.findIndex((t) => t.session === open);
  if (i < 0) return tabs[step > 0 ? 0 : tabs.length - 1].session;
  const next = tabs[(i + step + tabs.length) % tabs.length].session;
  return next === open ? null : next;
}

// ---- a tab keeps its place (this window's own, sessionStorage via maintabsstore) ----
// A tab is a place you come back to: the chat it last showed (the session's own,
// or one of its Helpers') and the Design board open in it. Per window, as the
// tab a window shows is: another window keeps its own.

/** What a tab showed last in this window: `chat`, a Helper's id (absent: the
 *  session's own chat); `board`, the Design board open in it (absent: none). */
export type TabPlace = { chat?: string; board?: string };
export type TabPlaces = Record<string, TabPlace>;

/** Note what `tab` shows now. `chat` the tab's own id, or null, is its own chat;
 *  `board` null closes its board; a key left out is kept. An entry with nothing
 *  left in it goes. Unchanged, the same object comes back (no write, no render). */
export function notePlace(places: TabPlaces, tab: string, patch: { chat?: string | null; board?: string | null }): TabPlaces {
  const was = places[tab] ?? {};
  const now: TabPlace = { ...was };
  if (patch.chat !== undefined) { if (patch.chat && patch.chat !== tab) now.chat = patch.chat; else delete now.chat; }
  if (patch.board !== undefined) { if (patch.board) now.board = patch.board; else delete now.board; }
  if (now.chat === was.chat && now.board === was.board) return places;
  const out = { ...places };
  if (now.chat === undefined && now.board === undefined) delete out[tab]; else out[tab] = now;
  return out;
}
/** The chat to open when `tab` comes forward: the helper it last showed, else its own. */
export const chatIn = (places: TabPlaces, tab: string): string => places[tab]?.chat ?? tab;
/** The Design board open in `tab`, or null. */
export const boardIn = (places: TabPlaces, tab: string): string | null => places[tab]?.board ?? null;
/** A closed tab forgets its place. */
export function dropPlace(places: TabPlaces, tab: string): TabPlaces {
  if (!(tab in places)) return places;
  const out = { ...places };
  delete out[tab];
  return out;
}

/** A tab this window closed: its session, its pin and where it stood. */
export type ClosedTab = { session: string; pinned: boolean; index: number; split?: unknown };

/** Note `id`'s tab as closed (newest first), before it leaves `tabs`. */
export function noteClosed(closed: ClosedTab[], tabs: Tab[], id: string): ClosedTab[] {
  const index = tabs.findIndex((t) => t.session === id);
  if (index < 0) return closed;
  const entry: ClosedTab = { session: id, pinned: tabs[index].pinned, index, ...(tabs[index].split ? { split: tabs[index].split } : {}) };
  return [entry, ...closed.filter((c) => c.session !== id)].slice(0, KEEP);
}

/** Put a tab back at `index`, clamped inside its group (pinned tabs lead).
 *  A session that has a tab is left where it is; so is each pane of a closed
 *  split that has since opened again somewhere, and the split comes back without it. */
export function putBack(tabs: Tab[], tab: ClosedTab): Tab[] {
  if (hasTab(tabs, tab.session)) return tabs;
  const open = new Set(tabs.flatMap((t) => (t.split ? leavesOf(t.split) : [t.session])));
  const back = pruneTab({ session: tab.session, pinned: tab.pinned, ...(tab.split ? { split: tab.split } : {}) }, (id) => !open.has(id));
  if (!back) return tabs;
  const pins = tabs.filter((t) => t.pinned).length;
  const at = tab.pinned ? Math.min(Math.max(tab.index, 0), pins) : Math.min(Math.max(tab.index, pins), tabs.length);
  return [...tabs.slice(0, at), back, ...tabs.slice(at)];
}

/** Ctrl+Shift+T: the newest closed tab whose session is still live and has no
 *  tab, and the list with it (and every one skipped on the way) gone. Archived,
 *  finished and deleted sessions are dropped for good. `tab` null: nothing to reopen. */
export function reopen(tabs: Tab[], closed: ClosedTab[], live: (id: string) => boolean): { tab: ClosedTab | null; closed: ClosedTab[] } {
  const i = closed.findIndex((c) => live(c.session) && !hasTab(tabs, c.session));
  return i < 0 ? { tab: null, closed: [] } : { tab: closed[i], closed: closed.slice(i + 1) };
}

/** A page an agent drives (headless Chrome, a driven check: the crash reporter's
 *  test, lib/reports.ts). It shows your strip but never changes it. */
export const isDriven = (): boolean => !!(globalThis as { navigator?: { webdriver?: boolean } }).navigator?.webdriver;

/** A save the bridge refused because another window saved first: the strip it holds now. */
export class StaleStrip extends Error {
  readonly current: TabStrip;
  constructor(current: TabStrip) { super("the strip changed in another window"); this.current = current; }
}

export interface StripStore {
  /** The strip as this window shows it: the bridge's last answer with this window's unsaved changes on top. */
  shown(): TabStrip;
  /** Change the strip now; it is saved behind any save already on its way. */
  apply(op: TabOp): Promise<void>;
  /** A read's answer. Ignored while this window's own saves are on their way (their answers are newer). */
  take(read: TabStrip): void;
  subscribe(fn: () => void): () => void;
}

/** The window's strip and its saves, one at a time and in order.
 *  `post` sends {base, tabs} and answers the strip the bridge kept, or throws
 *  StaleStrip with the one it holds; any other failure (an older bridge with no
 *  tabs route, the bridge down) keeps the change in this window only.
 *  `driven`: changes stay in this page and nothing is ever sent. */
export function createStripStore(opts: {
  initial: TabStrip;
  post: (body: { base: number; tabs: Tab[] }) => Promise<TabStrip>;
  driven: boolean;
}): StripStore {
  let held = opts.initial;          // the bridge's last word (or the cached copy, until it speaks)
  let heard = false;                // a read has answered: until then the cached copy gives way to anything
  const pending: TabOp[] = [];
  let saving = false;
  let cache: { held: TabStrip; n: number; out: TabStrip } | null = null;
  const listeners = new Set<() => void>();
  const emit = () => { cache = null; listeners.forEach((f) => f()); };

  const shown = (): TabStrip => {
    if (cache && cache.held === held && cache.n === pending.length) return cache.out;
    const out = pending.length ? { version: held.version, tabs: pending.reduce((t, op) => op(t), held.tabs) } : held;
    cache = { held, n: pending.length, out };
    return out;
  };

  async function drain() {
    if (saving) return;
    saving = true;
    try {
      while (pending.length) {
        const op = pending[0];
        // A 409 means another window saved first: the same change again, on its strip.
        for (let tries = 0; tries < 8; tries++) {
          const next = op(held.tabs);
          if (sameTabs(next, held.tabs)) break;
          try {
            held = await opts.post({ base: held.version, tabs: next });
            heard = true;
            break;
          } catch (e) {
            if (e instanceof StaleStrip) { held = e.current; heard = true; continue; }
            held = { version: held.version, tabs: next };     // no bridge to keep it: this window's own
            break;
          }
        }
        pending.shift();
        emit();
      }
    } finally {
      saving = false;
    }
  }

  return {
    shown,
    apply(op) {
      pending.push(op);
      emit();
      // A driven page's changes stay unsent, replayed on whatever the bridge says next.
      return opts.driven ? Promise.resolve() : drain();
    },
    take(read) {
      if (saving || (pending.length && !opts.driven)) return;
      // An answer older than a save this window already heard back on says nothing new.
      if (heard && read.version < held.version) return;
      heard = true;
      if (read.version === held.version && sameTabs(read.tabs, held.tabs)) return;
      held = read;
      emit();
    },
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

// ---- many tabs: the strip's sideways scroll and the ⌄ list (ticket 07) ----

/** How far a wheel turn over the strip scrolls it sideways, in px, or null to
 *  leave the event alone. A mouse wheel turns vertically, so its turn becomes
 *  sideways; a trackpad's sideways swipe (mostly x) already scrolls the strip.
 *  `mode` is WheelEvent.deltaMode: 1 counts lines, 2 pages (`page` px wide). */
export function wheelSideways(dx: number, dy: number, mode: number, page: number): number | null {
  if (Math.abs(dy) <= Math.abs(dx)) return null;
  return dy * (mode === 1 ? 16 : mode === 2 ? page : 1);
}

/** The scroll that puts `[left, left + width)` wholly in a view `view` px wide
 *  scrolled to `at`, moving it as little as it can; the same `at` when it shows. */
export function scrollToShow(at: number, view: number, left: number, width: number): number {
  if (left < at) return left;
  if (left + width > at + view) return Math.min(left, left + width - view);
  return at;
}

/** The ⌄ list's keyboard: which row a key moves to among `n`, or null for a
 *  key the list doesn't use. Up and Down wrap round; Home and End go to the ends. */
export function listStep(i: number, n: number, key: string): number | null {
  if (n <= 0) return null;
  if (key === "ArrowDown") return (i + 1) % n;
  if (key === "ArrowUp") return (i - 1 + n) % n;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  return null;
}

// ---- dragging a tab into order (ticket 06, TabStrip) ----
// A slot is a gap in the strip as it stands: slot k is just before tab k, and
// slot tabs.length is after the last tab. The drag reads the pointer as a slot,
// clamps it inside the dragged tab's group, and drops there with moveTab.

/** The slot under a pointer at `x`, given each tab's midpoint left to right. */
export const slotAt = (mids: number[], x: number): number => mids.filter((m) => m < x).length;

/** `slot` kept inside `id`'s group: a pinned tab's slots run from the strip's
 *  start to just after the last pinned tab, an unpinned tab's from there to the
 *  end. A drop past the group lands at its nearest edge. */
export function groupSlot(tabs: Tab[], id: string, slot: number): number {
  const tab = tabs.find((t) => t.session === id);
  const pins = tabs.filter((t) => t.pinned).length;
  const s = Math.min(Math.max(slot, 0), tabs.length);
  if (!tab) return s;
  return tab.pinned ? Math.min(s, pins) : Math.max(s, pins);
}

/** Move `id` to `slot` (a gap in the strip as it stands), clamped inside its
 *  group: dragging never pins or unpins. A drop where the tab already stands
 *  (either gap beside it), or a tab not in the strip, leaves the strip as it was. */
export function moveTab(tabs: Tab[], id: string, slot: number): Tab[] {
  const i = tabs.findIndex((t) => t.session === id);
  if (i < 0) return tabs;
  const s = groupSlot(tabs, id, slot);
  const at = s > i ? s - 1 : s;
  if (at === i) return tabs;
  const rest = tabs.filter((t) => t.session !== id);
  return [...rest.slice(0, at), tabs[i], ...rest.slice(at)];
}

/** The same move named by the tab it lands before (null: the end), so a save
 *  the bridge refused replays it beside the same neighbour, wherever that tab
 *  stands in the strip another window saved. A neighbour since closed: the end. */
export function moveBefore(tabs: Tab[], id: string, before: string | null): Tab[] {
  const k = before === null ? -1 : tabs.findIndex((t) => t.session === before);
  return moveTab(tabs, id, k < 0 ? tabs.length : k);
}

/** How far to scroll an overflowing strip each frame while a drag holds the
 *  pointer at `x`, in px: none in the middle, faster the nearer the pointer is
 *  to an end (`left`, `right`: the strip's edges), up to `max`, within `zone` px
 *  of it and past it. Negative scrolls back toward the start. */
export function edgeScroll(x: number, left: number, right: number, zone: number, max: number): number {
  if (right - left <= 2 * zone) zone = (right - left) / 3;
  if (x < left + zone) return -Math.round(max * Math.min(1, (left + zone - x) / zone));
  if (x > right - zone) return Math.round(max * Math.min(1, (x - (right - zone)) / zone));
  return 0;
}
