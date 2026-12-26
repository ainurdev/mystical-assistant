/**
 * What the open sheet knows of the weather at one desktop's saved place, in memory only.
 *
 * It sends one thing, `GET weather` at the desktop it was aimed at, and only when `ask` is called: on a tap.
 * That desktop may then ask a weather service on the internet, so there is no timer, no second try and no
 * other desktop asked instead. It never searches for or changes a place or a unit.
 *
 * The desktop lets only full access read it. `may` says whether this phone has that as far as the app knows:
 * without it nothing is sent, and an answer that was on its way is dropped.
 */
import { problemOf, type ErrorBody, type NodeLink, type Problem } from "../node/index.ts";
import { isObject, readWeather, type WeatherReading } from "./read.ts";

/** Without the desktop's own words, which are neither kept nor shown. `unreadable`: it answered, with nothing this app can use. */
export type WeatherProblem = Problem | { kind: "unreadable"; message: string };
/** `at`: when the desktop was asked, in ms on this phone's clock. How old the weather was by then, it doesn't say. */
export interface Sighting { reading: WeatherReading; at: number }
export interface WeatherState {
  nodeId: string | null;
  asking: boolean;
  /** The last answer. It stays while the desktop can't be reached, with its age. */
  last: Sighting | null;
  problem: WeatherProblem | null;
}
export const EMPTY: WeatherState = { nodeId: null, asking: false, last: null, problem: null };

function refusal(status: number, body: unknown): WeatherProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? "signature", message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "not_found", message };
  return { kind: "desktop", message };
}
/** After a refusal, or when another machine answers, the old reading isn't this phone's to show. */
const keeps = (p: WeatherProblem) => p.kind === "unreachable" || p.kind === "desktop" || p.kind === "unreadable";

export interface DesktopWeathers {
  get(): WeatherState;
  subscribe(on: () => void): () => void;
  /** The desktop whose sheet is open. Another than before wipes what was held. Asks nothing. */
  aim(nodeId: string): void;
  /** One request to that desktop. True: a new reading came. While one is on its way, another call does nothing. */
  ask(): Promise<boolean>;
  /** The sheet closed or the app left the front: an answer still on its way is dropped. The last reading stays, with its age. */
  leave(): void;
  /** Unpaired, paired anew, or no longer at full access. Null: every desktop. Nothing of it stays. */
  forget(nodeId: string | null): void;
}

/** One for the app. It writes nothing down and logs nothing. */
export function createDesktopWeather(link: NodeLink, may: (nodeId: string) => boolean, clock: () => number = Date.now): DesktopWeathers {
  let is = EMPTY, round = 0;
  const ears = new Set<() => void>();
  const set = (next: WeatherState) => { is = next; for (const f of [...ears]) f(); };
  const wipe = (nodeId: string | null) => { round++; if (is.asking || is.last || is.problem || is.nodeId !== nodeId) set({ ...EMPTY, nodeId }); };
  return {
    get: () => is,
    subscribe(on) { ears.add(on); return () => { ears.delete(on); }; },
    aim(nodeId) { if (nodeId !== is.nodeId) wipe(nodeId); },
    async ask() {
      const { nodeId } = is;
      if (nodeId === null || is.asking) return false;
      if (!may(nodeId)) { wipe(nodeId); return false; }
      const mine = ++round, at = clock();
      set({ ...is, asking: true, problem: null });
      let reading: WeatherReading | null = null, problem: WeatherProblem = { kind: "unreadable", message: "" };
      try {
        const got = await link.request({ nodeId, method: "GET", path: "/node/api/weather" });
        if (got.status !== 200) problem = refusal(got.status, got.body);
        else reading = readWeather(got.body);
      } catch (e) {
        problem = { ...problemOf(e, false), message: "" };
      }
      if (mine !== round) return false;      // left, turned to another desktop or forgotten meanwhile
      // Lowered meanwhile, and nobody told this store. A refusal is still worth its words.
      if (reading && !may(nodeId)) { wipe(nodeId); return false; }
      set(reading ? { ...EMPTY, nodeId, last: { reading, at } } : { ...EMPTY, nodeId, problem, last: keeps(problem) && may(nodeId) ? is.last : null });
      return reading !== null;
    },
    leave() {
      round++;
      if (is.asking) set({ ...is, asking: false });
    },
    forget(nodeId) { if (nodeId === null || nodeId === is.nodeId) wipe(is.nodeId); },
  };
}
