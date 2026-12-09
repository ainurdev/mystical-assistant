import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api, type SessionBrief } from "../api";
import { StaleStrip, createStripStore, isDriven, type ClosedTab, type TabOp, type TabPlaces, type TabStrip } from "./maintabs";
import { main } from "./queries";
import { isItem } from "./itemtabs";
import { leaves, treeOf } from "./splits";

/** The window's half of the Main area's Tab strip: the bridge's read, the
 *  saves, and the copy this browser keeps for the first paint. The rules are
 *  lib/maintabs.ts (pure, checked); the strip itself is the bridge's
 *  (bridge/tabs.py, ADR 0008).
 *
 *  The last strip seen is kept in localStorage and drawn before the bridge
 *  answers, as lib/workspaces.ts does with its sets, so the Main area doesn't
 *  jump on load. A page an agent drives (navigator.webdriver) reads the strip
 *  but never saves it, and never writes this copy either: a screenshot run
 *  can't open or close your tabs.
 *
 *  An older bridge has no /local/tabs: its read fails and the strip lives in
 *  this window (and this copy) until the bridge that has it starts. */
const CACHE_KEY = "hud-tabs-cache";
const driven = isDriven();

function readCache(): TabStrip {
  try {
    const s = JSON.parse(localStorage.getItem(CACHE_KEY) || "null") as TabStrip | null;
    if (s && typeof s.version === "number" && Array.isArray(s.tabs)) return s;
  } catch { /* no storage, or a bad copy */ }
  return { version: 0, tabs: [] };
}

const store = createStripStore({
  initial: readCache(),
  driven,
  post: (body) => api.saveTabs(body).then(({ version, tabs }) => ({ version, tabs }), (e: Error & { status?: number; data?: TabStrip }) => {
    if (e.status === 409 && e.data && Array.isArray(e.data.tabs)) throw new StaleStrip({ version: e.data.version, tabs: e.data.tabs });
    throw e;
  }),
});
if (!driven) store.subscribe(() => {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(store.shown())); } catch { /* private mode: this window only */ }
});

/** Change the strip (an operation from lib/maintabs). */
export const changeTabs = (op: TabOp): void => { void store.apply(op); };
/** The strip as this window shows it now (for a handler that runs between renders). */
export const tabsNow = (): TabStrip => store.shown();

/** The strip, and whether the bridge has answered (or failed to) once: `#/`
 *  waits for that before it picks a tab to land on. */
export function useMainTabs(): { strip: TabStrip; settled: boolean } {
  const q = useQuery(main.tabs());
  useEffect(() => { if (q.data && Array.isArray(q.data.tabs)) store.take(q.data); }, [q.data, q.dataUpdatedAt]);
  const strip = useSyncExternalStore(store.subscribe, store.shown, store.shown);
  return { strip, settled: q.status !== "pending" };
}

/* The window's own memory of its tabs, for its keys (lib/shortcuts): the tabs it
   showed, newest first (Ctrl+Tab), and the tabs it closed (Ctrl+Shift+T). In
   sessionStorage, so a reload of this window keeps them and another window has
   its own. The rules are lib/maintabs' noteShown / lastTab / noteClosed / reopen. */
const SEEN_KEY = "hud-tabs-seen";
const CLOSED_KEY = "hud-tabs-closed";

function readWindow<T>(key: string): T[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(key) || "[]");
    return Array.isArray(v) ? v as T[] : [];
  } catch { return []; }
}
function writeWindow(key: string, v: unknown[]) {
  try { sessionStorage.setItem(key, JSON.stringify(v)); } catch { /* no storage: this page only */ }
}
let seen = readWindow<string>(SEEN_KEY).filter((x) => typeof x === "string");
let closed = readWindow<ClosedTab>(CLOSED_KEY).filter((c) => c && typeof c.session === "string" && typeof c.index === "number");

export const seenTabs = (): string[] => seen;
export const setSeenTabs = (v: string[]): void => { if (v !== seen) { seen = v; writeWindow(SEEN_KEY, v); } };
export const closedTabs = (): ClosedTab[] => closed;
export const setClosedTabs = (v: ClosedTab[]): void => { if (v !== closed) { closed = v; writeWindow(CLOSED_KEY, v); } };

/* Where each tab was in this window (lib/maintabs TabPlace): the helper's chat it
   last showed and the Design board open in it. sessionStorage too: a reload of
   this window keeps them, another window has its own. */
const PLACES_KEY = "hud-tabs-places";
let places: TabPlaces = (() => {
  try {
    const v = JSON.parse(sessionStorage.getItem(PLACES_KEY) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v as TabPlaces : {};
  } catch { return {}; }
})();
const placeSubs = new Set<() => void>();
export const tabPlaces = (): TabPlaces => places;
export const setTabPlaces = (v: TabPlaces): void => {
  if (v === places) return;
  places = v;
  try { sessionStorage.setItem(PLACES_KEY, JSON.stringify(v)); } catch { /* no storage: this page only */ }
  placeSubs.forEach((f) => f());
};
/** The places, for a render that draws from them (the Design board). */
export function useTabPlaces(): TabPlaces {
  return useSyncExternalStore((f) => { placeSubs.add(f); return () => { placeSubs.delete(f); }; }, tabPlaces, tabPlaces);
}

/** The briefs of the tabs whose sessions the list doesn't carry (one too old
 *  for it, far down a project's history), read one by one and polled like a
 *  Helper's, so the tab still gets its title, ring, badge and model and they
 *  follow the session while it stays closed. Nothing is read before the list
 *  has landed (`listed` is null). A tab the bridge answered without a brief
 *  for (gone, not yours) maps to null; one still being read isn't in the map. */
export function useTabBriefs(listed: SessionBrief[] | null): Map<string, SessionBrief | null> {
  const strip = useSyncExternalStore(store.subscribe, store.shown, store.shown);
  const have = new Set((listed ?? []).map((s) => s.id));
  // Every pane's session, not only the ones naming a tab: a split's other chats and helpers need theirs too.
  const ids = listed ? [...new Set(strip.tabs.flatMap((t) => leaves(treeOf(t))))].filter((id) => !have.has(id) && !isItem(id)) : [];
  const got = useQueries({
    queries: ids.map((id) => ({ ...main.brief({ session: id }), retry: false })),
    // Structurally shared, so the same answers are the same object between renders.
    combine: (qs) => qs.map((q) => (q.data?.session ?? (q.isError ? null : undefined))),
  });
  const key = ids.map((id, i) => `${id}:${got[i] === null ? "-" : got[i] ? JSON.stringify(got[i]) : "?"}`).join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is what the reads said
  return useMemo(() => new Map(ids.flatMap((id, i) => (got[i] === undefined ? [] : [[id, got[i] as SessionBrief | null] as const]))), [key]);
}
