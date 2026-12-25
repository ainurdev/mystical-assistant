/**
 * What the open sheet knows about one desktop's load, in memory only.
 *
 * It sends one thing, `GET sysinfo` at the desktop it was aimed at, and only when `ask` is called: on a tap.
 * It has no timer, and never asks another desktop instead. One desktop is held at a time, so a reading can't
 * turn up under another one's name.
 */
import { problemOf, type ErrorBody, type NodeLink, type Problem } from "../node/index.ts";
import { isObject, readLoad, type LoadReading } from "./read.ts";

/** Without the desktop's own words, which are neither kept nor shown. `unreadable`: it answered, in a shape this app doesn't know. */
export type LoadProblem = Problem | { kind: "unreadable"; message: string };
/** `at`: when it was asked, in ms on this phone's clock. So an answer that took long never looks newer than it is. */
export interface Sighting { reading: LoadReading; at: number }
export interface LoadState {
  nodeId: string | null;
  asking: boolean;
  /** The last answer. It stays while the desktop can't be reached, and its age says what it's worth. */
  last: Sighting | null;
  problem: LoadProblem | null;
}
export const EMPTY: LoadState = { nodeId: null, asking: false, last: null, problem: null };

function refusal(status: number, body: unknown): LoadProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? "signature", message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "not_found", message };
  return { kind: "desktop", message };
}
/** The desktop may be as it was. After a refusal, or when another machine answers, the old reading isn't this phone's to show. */
const keeps = (p: LoadProblem) => p.kind === "unreachable" || p.kind === "desktop" || p.kind === "unreadable";

export interface DesktopLoads {
  get(): LoadState;
  subscribe(on: () => void): () => void;
  /** The desktop whose sheet is open. Another than before wipes what was held. Asks nothing. */
  aim(nodeId: string): void;
  /** One request to that desktop. True: a new reading came. While one is on its way, another call does nothing. */
  ask(): Promise<boolean>;
  /** The sheet closed or the app left the front: an answer still on its way is dropped. The last reading stays, with its age. */
  leave(): void;
  /** Unpaired or paired anew. Null: every desktop. Nothing of it stays. */
  forget(nodeId: string | null): void;
}

/** One for the app. It writes nothing down and logs nothing. */
export function createDesktopLoads(link: NodeLink, clock: () => number = Date.now): DesktopLoads {
  let is = EMPTY, round = 0;
  const ears = new Set<() => void>();
  const set = (next: LoadState) => { is = next; for (const f of [...ears]) f(); };
  return {
    get: () => is,
    subscribe(on) { ears.add(on); return () => { ears.delete(on); }; },
    aim(nodeId) {
      if (nodeId === is.nodeId) return;
      round++;
      set({ ...EMPTY, nodeId });
    },
    async ask() {
      const { nodeId } = is;
      if (nodeId === null || is.asking) return false;
      const mine = ++round, at = clock();
      set({ ...is, asking: true, problem: null });
      let reading: LoadReading | null = null, problem: LoadProblem = { kind: "unreadable", message: "" };
      try {
        const got = await link.request({ nodeId, method: "GET", path: "/node/api/sysinfo" });
        if (got.status !== 200) problem = refusal(got.status, got.body);
        else reading = readLoad(got.body);
      } catch (e) {
        problem = { ...problemOf(e, false), message: "" };
      }
      if (mine !== round) return false;      // left, turned to another desktop or forgotten meanwhile
      set(reading ? { ...EMPTY, nodeId, last: { reading, at } } : { ...EMPTY, nodeId, problem, last: keeps(problem) ? is.last : null });
      return reading !== null;
    },
    leave() {
      round++;
      if (is.asking) set({ ...is, asking: false });
    },
    forget(nodeId) {
      if (nodeId !== null && nodeId !== is.nodeId) return;
      round++;
      set({ ...EMPTY, nodeId: is.nodeId });
    },
  };
}
