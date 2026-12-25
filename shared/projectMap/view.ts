/**
 * What the map panel knows and does, without a screen: one desktop, one project. It only reads.
 *
 * Reads happen only while it is `on` (in front, connected, allowed). Going off drops every read under
 * way, so its late answer lands nowhere. What was read stays, in memory only, and is called old. A
 * refusal, or an answer about something else, takes it away.
 *
 * While the desktop makes a map by itself, the state is read every few seconds until that ends.
 */
import { sameMap, type Look, type MapClient, type MapProblem, type Pick } from "./client.ts";
import { samePlace, type MapPlace } from "./places.ts";
import type { CodeMap } from "./read.ts";

export type Step = { k: "parts" } | { k: "part"; id: string } | { k: "item"; id: string };
/** How a build that was seen running ended, as far as it shows. "same": nothing is newer. */
export type Told = { k: "made"; at: number | null } | { k: "same"; first: boolean };

/** One file of the checkout a map is of. #72's FileTarget takes it as it is. */
export interface MapFile { place: { nodeId: string; project: string; path: string; branch: string | null; main: boolean }; path: string }

export interface MapView {
  on: boolean; pick: Pick;
  look: Look | null; /** Epoch seconds. */ lookAt: number | null; looking: boolean;
  /** Why the last look failed. With `look` there too, that one is old. */
  problem: MapProblem | null;
  map: { value: CodeMap; of: Look } | null; opening: boolean;
  /** The pages over the panel, the last one in front. */
  trail: readonly Step[];
  /** The folder is being looked at once more, before a file in it is handed on. */
  checking: boolean;
  /** Why the map didn't open, or a file wasn't handed on. */
  trouble: MapProblem | null;
  told: Told | null;
}

export interface ViewParts {
  client: MapClient; project: string;
  /** Where to begin: null, or left out, is the project's own folder. */
  first?: Pick;
  now(): number; /** Runs `fn` once, later. Returns how to call it off. */ later(fn: () => void, ms: number): () => void;
}
export const LOOK_MS = 3000;
/** Only silence leaves what was read standing. */
const SILENT = new Set(["unreachable", "desktop"]);

export interface MapViewStore {
  get(): MapView;
  subscribe(fn: () => void): () => void;
  setOn(on: boolean): void;
  /** Everything read is gone, as after an unpairing. */
  forget(): void;
  look(): void;
  /** Another checkout, picked by a person. */
  pick(pick: Pick): void;
  open(): void;
  go(step: Step): void;
  /** One page back. False: none was open. */
  back(): boolean;
  close(): void;
  /** Hands `path` on once a fresh look found the same folder and map. Else nothing is handed on, and `trouble` says why. */
  file(path: string, hand: (file: MapFile) => void): void;
}

/** Whether the map that was opened is still the one of that folder. */
export const sameDrawing = (a: Look, b: Look): boolean => samePlace(a.place, b.place) && b.state.exists && a.state.built_at === b.state.built_at && a.state.built_commit === b.state.built_commit;
/** A checkout the desktop listed as one. A project folder that isn't in that list can be read, but no file of it is handed on. */
export const canHand = (p: MapPlace): boolean => p.kind !== "folder" && p.usable;

export function createMapView({ client, project, first = null, now, later }: ViewParts): MapViewStore {
  const nothing = { look: null, lookAt: null, looking: false, problem: null, map: null, opening: false, trail: [], checking: false, trouble: null, told: null } as const;
  let s: MapView = { ...nothing, on: false, pick: first };
  /** The look at which a build was first seen running. */
  let began: Look | null = null, stop: (() => void) | null = null;
  /** Reads under way: a newer one, or going off, makes an older one's answer nobody's. */
  const turn = { look: 0, read: 0 };
  const heard = new Set<() => void>();
  const set = (next: Partial<MapView>) => { s = { ...s, ...next }; for (const fn of [...heard]) fn(); };
  const hush = () => { stop?.(); stop = null; };
  const drop = () => { turn.look++; turn.read++; hush(); };

  function failed(problem: MapProblem): void {
    if (SILENT.has(problem.kind)) return set({ looking: false, opening: false, checking: false, problem });
    drop(); began = null;
    set({ ...nothing, problem });
  }
  function settle(l: Look): Told | null {
    if (l.state.building) { began ??= l; return null; }
    if (!began) return null;
    const was = began.state;
    began = null;
    return l.state.exists && l.state.built_at !== was.built_at ? { k: "made", at: l.state.built_at } : { k: "same", first: !was.exists };
  }
  function look(): void {
    if (!s.on) return;
    hush();
    const mine = ++turn.look;
    set({ looking: true });
    void client.look(project, s.pick).then((got) => {
      if (mine !== turn.look) return;
      if (!got.ok) failed(got.problem);
      else {
        const told = settle(got.value), { place } = got.value;
        // From here on it is this very checkout, on this branch: the chat's folder led here once.
        set({ ...(s.pick && "folder" in s.pick ? { pick: place.own ? null : { path: place.path, branch: place.branch } } : {}), look: got.value, lookAt: now(), looking: false, problem: null, trouble: null, ...(told ? { told } : {}) });
      }
      if (began && s.on) stop = later(look, LOOK_MS);
    });
  }
  const quit = () => { turn.read++; return { opening: false, checking: false, trouble: null }; };

  return {
    get: () => s,
    subscribe(fn) { heard.add(fn); return () => { heard.delete(fn); }; },
    setOn(on) {
      if (on === s.on) return;
      drop();
      set({ on, looking: false, opening: false, checking: false });
      if (on) look();
    },
    forget() { drop(); began = null; set({ ...nothing, pick: first }); },
    look,
    pick(pick) {
      drop(); began = null;
      set({ ...nothing, pick });
      look();
    },
    open() {
      const l = s.look;
      if (!l || s.opening) return;
      if (s.map && sameDrawing(s.map.of, l)) return set({ trail: [{ k: "parts" }], trouble: null });
      if (!s.on) return;
      const mine = ++turn.read;
      set({ opening: true, checking: false, trouble: null });
      void client.open(l).then((got) => {
        if (mine !== turn.read) return;
        if (got.ok) return set({ opening: false, map: { value: got.value, of: l }, trail: [{ k: "parts" }] });
        // About the page, and not about who may see it or where it is.
        if (["no_page", "too_big", "unreadable", "unavailable", "conflict", "off"].includes(got.problem.kind)) return set({ opening: false, trouble: got.problem });
        failed(got.problem);
      });
    },
    go(step) { set({ ...quit(), trail: [...s.trail, step] }); },
    back() {
      if (!s.trail.length) return false;
      set({ ...quit(), trail: s.trail.slice(0, -1) });
      return true;
    },
    close() { set({ ...quit(), trail: [] }); },
    file(path, hand) {
      const l = s.look, of = s.map?.of;
      if (!l || !of || !s.on || s.checking || s.opening) return;
      const mine = ++turn.read, no = (message: string) => set({ checking: false, trouble: { kind: "moved", message } });
      set({ checking: true, trouble: null });
      void client.look(project, of.place).then((got) => {
        if (mine !== turn.read) return;
        if (!got.ok) return failed(got.problem);
        const { place } = got.value;
        if (!sameMap(l, got.value) || !sameDrawing(of, got.value) || !canHand(place)) return no("The folder or its map changed since you opened it, so the file wasn't opened. Close the map and look again.");
        set({ checking: false, trail: [] });
        hand({ place: { nodeId: place.nodeId, project: place.project, path: place.path, branch: place.branch, main: place.kind === "main" }, path });
      });
    },
  };
}
